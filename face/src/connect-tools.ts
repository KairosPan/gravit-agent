// face/src/connect-tools.ts
/**
 * `connect_card`: the conversation's tool for the guided connect of a phone network (spec
 * 2026-12-18-guided-connect-design.md §6.2). It writes nothing and stores nothing: it tells the page which network's
 * card to draw (the page watches the tool call) and hands gravit the facts of {@link CONNECT_GUIDE}. It runs only in a
 * turn the operator's message opened ({@link OPERATOR_ONLY}, checked first) and only in a web turn: a phone-origin
 * turn is refused in {@link PHONE_REFUSAL}. No key, handle or message passes through it, in or out.
 * @module
 */
import type { TaskOrigin } from "./conversation.ts";
import type { DeskToolDefinition } from "./desk-tools.ts";
import { seatUrl } from "./account-seat.ts";
import { CONNECT_GUIDE, CONNECT_NETWORKS, type ConnectNetwork } from "./connect-guide.ts";
import { OPERATOR_ONLY } from "./task-tools.ts";

export { CONNECT_GUIDE, type ConnectNetwork };

/** The tool's name. */
export const CONNECT_TOOL = "connect_card";

/** What a phone-origin turn is told. */
export const PHONE_REFUSAL = "A connect card shows only in the browser: open gravit on your computer.";

/** What the result's `rule` says. */
const RULE = "The page draws the card for where the connection stands. Never ask for a key in the chat: keys go on the card.";

/** What the tool closes over: `operatorTurn()` and `turnOrigin()` read on every call; `connected(network)` whether the
 * Account already has that network connected (`undefined`: it could not be read, and the result omits `connected`). */
export interface ConnectToolDeps {
  operatorTurn: () => boolean;
  turnOrigin: () => TaskOrigin;
  connected: (network: ConnectNetwork) => Promise<boolean | undefined>;
}

const asJson = (_args: unknown, value: unknown): { type: "text"; text: string }[] => [{ type: "text", text: JSON.stringify(value) }];
const objectOf = (args: unknown): Record<string, unknown> => (args !== null && typeof args === "object" ? (args as Record<string, unknown>) : {});
const isNetwork = (v: unknown): v is ConnectNetwork => typeof v === "string" && (CONNECT_NETWORKS as readonly string[]).includes(v);

const STRINGS = { type: "array", items: { type: "string" } };

/**
 * The Account's identity read as a `connected` function: `GET /api/account/identity` at the Account's URL
 * (`FACE_ACCOUNT_URL`), a plain loopback read like the seat's, 3 s at most. A network is connected when `networks`
 * has a row for it; any failure or a body of another shape is `undefined`.
 */
export function accountConnected(deps: { url?: string; fetch?: typeof fetch; timeoutMs?: number } = {}): ConnectToolDeps["connected"] {
  return async (network) => {
    try {
      const doFetch = deps.fetch ?? fetch;
      const res = await doFetch(`${deps.url ?? seatUrl()}/api/account/identity`, { signal: AbortSignal.timeout(deps.timeoutMs ?? 3_000) });
      if (!res.ok) return undefined;
      const body = (await res.json()) as { networks?: unknown };
      if (!Array.isArray(body.networks)) return undefined;
      return body.networks.some((row) => objectOf(row).network === network && objectOf(row).state === "connected");
    } catch {
      return undefined;
    }
  };
}

/** The one tool, in a list as the other conversation tools' definitions are. */
export function connectToolDefinitions(deps: ConnectToolDeps): DeskToolDefinition[] {
  const connect: DeskToolDefinition = {
    name: CONNECT_TOOL,
    description:
      "Put a connect card in the thread, for connecting a phone network (telegram, slack or imessage) to the Account. " +
      "Call it when the operator asks to connect one, and again after every [connect · <network> · <outcome>] line that does not end the flow " +
      "(key taken, key refused, heard someone, conflict, not me): the page draws the card for where the connection stands, so say the next step in a sentence or two, then call it. " +
      "A line that ends the flow (connected, stopped, expired, lost) gets words and no card. " +
      "It returns the network's guide, in facts for each stage (token, hi, who, done): put them in your own words. " +
      "Keys go on the card, never in the chat: never ask for one or repeat one. If the result says connected, say so and raise no card. " +
      "Only in a turn the operator's message opened, and only in the browser.",
    parameters: {
      type: "object",
      properties: { network: { type: "string", enum: [...CONNECT_NETWORKS] } },
      required: ["network"],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: "object",
        properties: {
          ok: { type: "boolean", const: true },
          network: { type: "string", enum: [...CONNECT_NETWORKS] },
          connected: { type: "boolean" },
          guide: {
            type: "object",
            properties: { token: STRINGS, hi: STRINGS, who: STRINGS, done: STRINGS },
            required: ["token", "hi", "who", "done"],
            additionalProperties: false,
          },
          rule: { type: "string" },
        },
        required: ["ok", "network", "guide", "rule"],
        additionalProperties: false,
      },
      render: asJson,
    },
    timeoutMs: 15_000,
    async execute(args) {
      if (!deps.operatorTurn()) throw new Error(OPERATOR_ONLY);
      if (deps.turnOrigin().kind !== "web") throw new Error(PHONE_REFUSAL);
      const { network } = objectOf(args);
      if (!isNetwork(network)) throw new Error(`network must be one of ${CONNECT_NETWORKS.join(", ")}`);
      const connected = await deps.connected(network);
      const guide = CONNECT_GUIDE[network];
      return {
        ok: true, network, ...(connected === undefined ? {} : { connected }),
        guide: { token: [...guide.token], hi: [...guide.hi], who: [...guide.who], done: [...guide.done] },
        rule: RULE,
      };
    },
    presentCall: (args) => ({ card: "generic", title: `Connect ${String(objectOf(args).network ?? "")}`, kind: "read" }),
  };
  return [connect];
}
