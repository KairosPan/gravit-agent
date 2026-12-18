// face/tests/connect-smoke.test.ts
/** The guided connect on a REAL composed tree (docs/superpowers/specs/2026-12-18-guided-connect-design.md, plan Task 8):
 * gravit's one conversation and its tasks (src/tasks.ts `installRouter`, given `home`, so the conversation carries
 * src/connect-tools.ts's `connect_card`), the face's Account proxy (src/account-proxy.ts) pointed at a stand-in Account
 * on 127.0.0.1, port 0, written in this file: `GET /api/account/identity` (nothing connected) and
 * `POST /api/account/identity/telegram/token`, which records the body as it came and answers a pending view. The stand-in
 * is the smallest the test needs; tests/fake-phone-account.ts has neither route. One boot, in this order:
 * 1. a bot token posted first, as the page posts it, through the face's `/data/account/identity/telegram/token`, reaches
 *    the stand-in byte for byte, and the face answers the stand-in's view; the turns after it run with it already in the face;
 * 2. an operator prompt over the browser's Remote wire has the stub call `connect_card({ network: "telegram" })`: the
 *    conversation's request offered `connect_card` among its tools, no registration was refused, and the result is the
 *    Telegram guide (its four stages) with `connected: false`, not an error; then a second operator turn;
 * 3. no model request body (every turn, the tool result among them), no event of the conversation's log and no line of the
 *    face's own log holds a trace of that token.
 *
 * The model is the shared stub on `stub/echo`, scripted per session by its preset. The model call never sees the token:
 * the test posts it as the page does, straight to the proxy. No memory, no market (the helpers), the Account seat off, and
 * `FACE_ACCOUNT_URL` set to the stand-in for the tool's own read; the operator's Account is never asked.
 *
 * Own file, gated: FACE_SMOKE=1.
 * @module
 */
import "./helpers/no-market.ts";
import "./helpers/no-memory.ts";
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Context } from "@deepseek-ai/cordis";
import { installModelSelection } from "@deepseek-ai/dsh-agent";
import type { GenerateOptions } from "@deepseek-ai/dsh-llm";
import { SessionId } from "@deepseek-ai/dsh-session";
import { registerAccountProxy } from "../src/account-proxy.ts";
import { bootFace, type BootedFace } from "../src/boot.ts";
import { installConversation, type ConversationCtxLike } from "../src/conversation.ts";
import { CONNECT_GUIDE } from "../src/connect-tools.ts";
import { CONVERSATION_PRESET } from "../src/desk-names.ts";
import type { DeskSessionDeps } from "../src/desk-session.ts";
import { isTrustedDataRequest } from "../src/http.ts";
import { setupFaceProfile } from "../src/setup.ts";
import { strategyFolder } from "../src/strategy-memory.ts";
import { rosterBots } from "../src/task-worker.ts";
import { listBots } from "../src/bots.ts";
import { installRouter, installTasks, type TasksCtxLike } from "../src/tasks.ts";
import { makeBotsRoot } from "./bots-fixture.ts";
import { mountClient, remote, signIn } from "./remote.ts";
import { StubAdapter, type StubReply } from "./stub-llm.ts";

const gated = process.env.FACE_SMOKE !== "1";
const skip = gated && "set FACE_SMOKE=1";
const STUB = { provider: "stub", model: "echo" };
const CONNECT = "CONNECT_TELEGRAM";
/** A made-up bot token in Telegram's shape; it exists nowhere. */
const TOKEN = "7123456789:AAsmokeConnectTokenNotARealOne_x9Q";

type Message = GenerateOptions["messages"][number];
type Ev = { type: string; data?: unknown };
const sourceOf = (m: { source?: unknown }): Record<string, unknown> => (m.source ?? {}) as Record<string, unknown>;
const textOf = (m: Message): string => m.content.map((b) => ("text" in b ? b.text : "")).join("\n");

function trigger(r: GenerateOptions): { message?: Message; results: number } {
  for (let i = r.messages.length - 1; i >= 0; i--) {
    if (sourceOf(r.messages[i]!).kind === "user") {
      return { message: r.messages[i], results: r.messages.slice(i + 1).filter((m) => sourceOf(m).kind === "tool").length };
    }
  }
  return { results: 0 };
}

async function waitFor(what: string, check: () => boolean | Promise<boolean>, ms = 30_000): Promise<void> {
  const until = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > until) throw new Error(`timed out waiting for ${what}`);
    await new Promise((done) => setTimeout(done, 25));
  }
}

/** The stand-in Account: the identity read and the Telegram token route, nothing else. */
class StandinAccount {
  url = "";
  /** Every token body, exactly as it arrived. */
  readonly tokenBodies: string[] = [];
  private readonly server = createServer((req, res) => { void this.serve(req, res); });
  async listen(): Promise<this> {
    await new Promise<void>((done) => { this.server.listen(0, "127.0.0.1", done); });
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }
  async close(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise<void>((done) => { this.server.close(() => done()); });
  }
  private async serve(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const reply = (status: number, body: unknown): void => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    const path = new URL(req.url ?? "/", "http://x").pathname;
    if (req.method === "GET" && path === "/api/account/identity") return reply(200, { ok: true, networks: [], routing: {} });
    if (req.method === "POST" && path === "/api/account/identity/telegram/token") {
      this.tokenBodies.push(Buffer.concat(chunks).toString("utf8"));
      return reply(200, { ok: true, pending: { network: "telegram", state: "waiting", bot: "smoke_bot" } });
    }
    return reply(404, { ok: false, error: "no such route" });
  }
}

const made: string[] = [];
const stops: (() => Promise<void> | void)[] = [];
after(async () => {
  for (const stop of stops.splice(0).reverse()) await stop();
  await Promise.all(made.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

test("the guided connect on a real face: connect_card is on the conversation's layer, answers the guide; a token through the proxy reaches the Account unchanged and never enters the log", { skip, timeout: 240_000 }, async () => {
  const home = await mkdtemp(join(tmpdir(), "face-connect-home-"));
  made.push(home);
  const root = await realpath(await mkdtemp(join(tmpdir(), "face-connect-root-")));
  made.push(root);
  const bots = await makeBotsRoot();
  made.push(bots);
  await mkdir(join(root, ".git"));
  setupFaceProfile(home);
  const patchPath = join(home, "profiles", "face", "cordis.patch.yml");
  const patch = readFileSync(patchPath, "utf8").replace(/^\[\][ \t]*$/m, "");
  writeFileSync(patchPath, `${patch}\n- id: mcp-akshare\n  disabled: true\n- id: mcp-account\n  disabled: true\n` +
    `- id: agent-default-model\n  config:\n    provider: ${STUB.provider}\n    model: ${STUB.model}\n`);

  const account = await new StandinAccount().listen();
  stops.push(() => account.close());
  const priorUrl = process.env.FACE_ACCOUNT_URL;
  process.env.FACE_ACCOUNT_URL = account.url;
  stops.push(() => { if (priorUrl === undefined) delete process.env.FACE_ACCOUNT_URL; else process.env.FACE_ACCOUNT_URL = priorUrl; });

  const booted: BootedFace = await bootFace({ profileName: "face", port: 0, dshHome: home, botsRoot: bots });
  stops.push(() => booted.dispose());
  const { ctx } = booted;
  const offered: string[][] = [];
  const requests: string[] = [];
  const lines: string[] = [];
  const log = (line: string): void => { lines.push(line); };
  ctx.llm.registerAdapter([STUB.provider], new StubAdapter((r: GenerateOptions): StubReply => {
    requests.push(JSON.stringify({ messages: r.messages, tools: r.tools }));
    if (r.purpose !== undefined) return { kind: "text", text: "connect smoke" };
    const header = ctx.sessions.get(r.sessionId!)?.header;
    if (header?.agentPreset !== CONVERSATION_PRESET) return { kind: "text", text: "OK" };
    offered.push((r.tools ?? []).map((t) => t.name));
    const { message, results } = trigger(r);
    if (message !== undefined && textOf(message).includes(CONNECT)) {
      return results === 0 ? { kind: "tool", name: "connect_card", args: { network: "telegram" } } : { kind: "text", text: "Open the card and paste the token there." };
    }
    return { kind: "text", text: "OK" };
  }));
  const install: NonNullable<DeskSessionDeps["installModelSelection"]> = (agentCtx, ref) => installModelSelection(agentCtx as unknown as Context, ref);
  const router = await installRouter({
    conversation: () => installConversation({ ctx: ctx as unknown as ConversationCtxLike, home, route: STUB, installModelSelection: install, log }),
    tasks: (held) => installTasks(ctx.webServer, {
      ctx: ctx as unknown as TasksCtxLike, root, route: STUB, installModelSelection: install, conversation: held,
      bots: rosterBots(home, () => listBots(bots, () => (ctx.get("agentPresets") as { list(): Promise<{ id: string; broken?: string }[]> }).list(), booted.botPresets.errors)),
      strategy: async (name) => ({ dir: await strategyFolder(root, name) }),
      home, isTrusted: isTrustedDataRequest, log,
    }),
    log,
  });
  if (!("sessionId" in router)) throw new Error(`the conversation was not installed: ${lines.join(" | ")}`);
  stops.push(async () => { await router.tasks.dispose(); await router.conversation.dispose(); });
  await router.tasks.ready;
  const proxy = registerAccountProxy(ctx.webServer, { url: account.url });
  stops.push(() => proxy.dispose());
  const base = `http://127.0.0.1:${ctx.webServer.port}`;
  mountClient(ctx);
  const cookie = await signIn(ctx, base);
  const sessionId = router.sessionId;

  const events = (): readonly Ev[] => ctx.agents.get(SessionId(sessionId))!.session.snapshotEvents() as readonly Ev[];
  const results = (): { isError?: boolean; text: string }[] => events().filter((e) => e.type === "tool/result").map((e) => {
    const m = (e.data as { message: { isError?: boolean; content: { text?: string }[] } }).message;
    return { isError: m.isError, text: m.content.map((b) => b.text ?? "").join("\n") };
  });

  /* 1. the token first, as the page posts it, through the face's proxy: the turns after it run with it already in the face */
  const body = JSON.stringify({ token: TOKEN });
  const posted = await fetch(`${base}/data/account/identity/telegram/token`, {
    method: "POST", headers: { "content-type": "application/json", cookie, origin: base }, body,
  });
  assert.equal(posted.status, 200, await posted.clone().text());
  const view = (await posted.json()) as { ok?: boolean; pending?: { state?: string } };
  assert.deepEqual([view.ok, view.pending?.state], [true, "waiting"], "the face answers the Account's view");
  assert.deepEqual(account.tokenBodies, [body], "the token reached the Account byte for byte, once");

  /* 2. then an operator prompt: the stub calls connect_card; later a second turn */
  await remote(base, cookie, "session/prompt", {
    request: { requestId: `connect-smoke-${crypto.randomUUID()}`, sessionId, mode: "queue", content: [{ type: "text", text: CONNECT }] },
  });
  await waitFor("the connect_card result", () => results().length > 0, 60_000);
  await waitFor("the conversation idle", () => ctx.agents.get(SessionId(sessionId))!.status === "idle", 60_000);
  assert.ok(offered.length > 0, "the conversation's turn reached the model");
  assert.ok(offered[0]!.includes("connect_card"), `connect_card is on the conversation's layer; saw ${JSON.stringify(offered[0])}`);
  assert.deepEqual(lines.filter((l) => l.includes("not registered")), [], "no registration was refused");
  const [result] = results();
  assert.notEqual(result!.isError, true, result!.text);
  const answer = JSON.parse(result!.text) as { ok: boolean; network: string; connected?: boolean; guide: Record<string, string[]> };
  assert.deepEqual([answer.ok, answer.network, answer.connected], [true, "telegram", false]);
  assert.deepEqual(Object.keys(answer.guide).sort(), ["done", "hi", "token", "who"], "the guide has its four stages");
  assert.deepEqual(answer.guide, JSON.parse(JSON.stringify(CONNECT_GUIDE.telegram)), "and it is Telegram's");

  const before = requests.length;
  await remote(base, cookie, "session/prompt", {
    request: { requestId: `connect-smoke-${crypto.randomUUID()}`, sessionId, mode: "queue", content: [{ type: "text", text: "and now?" }] },
  });
  await waitFor("the second turn's request", () => requests.length > before, 60_000);
  await waitFor("the conversation idle again", () => ctx.agents.get(SessionId(sessionId))!.status === "idle", 60_000);

  /* 3. no trace of it anywhere the conversation or the face keeps, or in anything the model was sent */
  assert.ok(requests.length >= 3, "the model saw the first turn, its tool result and the second turn");
  assert.ok(requests.every((q) => !q.includes(TOKEN)), "no model request body holds the token");
  assert.ok(!JSON.stringify(events()).includes(TOKEN), "the conversation's log holds no token");
  assert.ok(!lines.join("\n").includes(TOKEN), "nor does the face's log");
});
