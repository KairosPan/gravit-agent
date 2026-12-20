// face/tests/connect-tools.test.ts
/** `connect_card` (src/connect-tools.ts): its guards in order, its argument, the guide and rule it returns, `connected`
 * from an injected read, the Account read's own shape, and a guide with no key in it. Nothing here reaches a network. */
import test from "node:test";
import assert from "node:assert/strict";
import type { TaskOrigin } from "../src/conversation.ts";
import { CONNECT_GUIDE, CONNECT_TOOL, PHONE_REFUSAL, accountConnected, connectToolDefinitions, type ConnectNetwork } from "../src/connect-tools.ts";
import { OPERATOR_ONLY } from "../src/task-tools.ts";

const exec = { signal: new AbortController().signal } as never;
function tool(opts: { operator?: boolean; origin?: TaskOrigin; connected?: boolean | undefined } = {}) {
  const def = connectToolDefinitions({
    operatorTurn: () => opts.operator ?? true,
    turnOrigin: () => opts.origin ?? { kind: "web" },
    connected: async () => ("connected" in opts ? opts.connected : false),
  })[0]!;
  return def;
}
const run = (def: ReturnType<typeof tool>, args: unknown) => def.execute(args as never, exec) as Promise<Record<string, unknown>>;

test("refuses outside an operator turn", async () => {
  await assert.rejects(run(tool({ operator: false }), { network: "telegram" }), (e: Error) => e.message === OPERATOR_ONLY);
});

test("refuses a phone turn", async () => {
  await assert.rejects(run(tool({ origin: { kind: "phone", network: "telegram" } }), { network: "telegram" }), (e: Error) => e.message === PHONE_REFUSAL);
});

test("refuses an unknown network", async () => {
  await assert.rejects(run(tool(), { network: "signal" }));
  await assert.rejects(run(tool(), {}));
});

test("returns the network's guide and rule", async () => {
  const out = await run(tool(), { network: "slack" });
  assert.equal(out.ok, true);
  assert.equal(out.network, "slack");
  assert.deepEqual(out.guide, CONNECT_GUIDE.slack);
  assert.match(String(out.rule), /Never ask for a key in the chat/);
  assert.equal(CONNECT_TOOL, "connect_card");
});

test("says connected when the Identity read says so", async () => {
  assert.equal((await run(tool({ connected: true }), { network: "telegram" })).connected, true);
});

test("omits connected when the read is unavailable", async () => {
  const out = await run(tool({ connected: undefined }), { network: "telegram" });
  assert.equal("connected" in out, false);
});

test("no guide sentence looks like a key", () => {
  const key = /\d{6,12}:[A-Za-z0-9_-]{25,}|x(?:ox[abposre]|app)-/;
  for (const network of Object.keys(CONNECT_GUIDE) as ConnectNetwork[])
    for (const stage of Object.values(CONNECT_GUIDE[network])) for (const s of stage) assert.equal(key.test(s), false, s);
});

test("the description names the connect line", () => {
  assert.ok(tool().description.includes("[connect · "));
  assert.equal(tool().timeoutMs, 15_000);
});

test("the Account read: a row for the network is connected, a failure is undefined", async () => {
  const body = (b: unknown, ok = true) => (async () => ({ ok, json: async () => b }) as Response) as typeof fetch;
  const rows = { networks: [{ network: "telegram", state: "connected" }] };
  assert.equal(await accountConnected({ fetch: body(rows) })("telegram"), true);
  assert.equal(await accountConnected({ fetch: body(rows) })("slack"), false);
  assert.equal(await accountConnected({ fetch: body(rows, false) })("telegram"), undefined);
  assert.equal(await accountConnected({ fetch: body({}) })("telegram"), undefined);
  assert.equal(await accountConnected({ fetch: (async () => { throw new Error("down"); }) as typeof fetch })("telegram"), undefined);
});
