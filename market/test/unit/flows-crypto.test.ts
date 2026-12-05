import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isRefusal, type Refusal } from "../../src/core/errors.ts";
import type { CnHttp, CnReply } from "../../src/live/cn-http.ts";
import { cryptoFlows, LLAMA_URL } from "../../src/live/flows-crypto.ts";
import type { FlowPart, FlowRow } from "../../src/live/flows.ts";
import { LLAMA_HOST, LOCAL_HOSTS } from "../../src/live/local-http.ts";

type Figure = Record<string, number>;
type Asset = { symbol: string; pegType: string; chainCirculating: Record<string, Record<string, Figure | undefined>> };
type Reply = { peggedAssets: Asset[] };
const BODY = readFileSync(new URL("../fixtures/flows/crypto-stablecoins.json", import.meta.url), "utf8");
const LLAMA = JSON.parse(BODY) as Reply;

const text = (s: string, status = 200): CnReply => ({ status, bytes: new TextEncoder().encode(s) });
const part = (v: FlowPart | Refusal): FlowPart => { if (isRefusal(v)) throw new Error(`refused: ${v.message}`); return v; };
const refused = (v: FlowPart | Refusal): Refusal => { if (!isRefusal(v)) throw new Error("answered"); return v; };
/** Saturday 2026-12-05 23:30 in New York: already Sunday in UTC */
const CLOCK = (): number => Date.parse("2026-12-05T23:30:00-05:00");

/** a fake DefiLlama: what the one ask answers (the fixture unless said), the URLs asked and each ask's bounds */
function net(answer: (n: number) => CnReply = () => text(BODY)) {
  const sent: string[] = [];
  const inits: Array<Parameters<CnHttp>[1]> = [];
  const http: CnHttp = async (url, init) => { sent.push(url); inits.push(init); return answer(sent.length); };
  return { http, sent, inits };
}
const read = async (reply: Reply | string = BODY): Promise<FlowPart | Refusal> =>
  cryptoFlows({ http: net(() => text(typeof reply === "string" ? reply : JSON.stringify(reply))).http, clock: CLOCK }).chains();

// ---- a chain's figures, worked out here apart from the module -----------------------------------------------------------------------
const PREVIOUS = { "1d": "circulatingPrevDay", "7d": "circulatingPrevWeek", "30d": "circulatingPrevMonth" } as const;
/** over the dollar-pegged assets on the chain: what is in circulation now, and each window's current less the previous figure, summed
 * over the assets that have that figure (null when none has) */
function chainOf(reply: Reply, chain: string): { amount: number; "1d": number | null; "7d": number | null; "30d": number | null } {
  const out = { amount: 0, "1d": null as number | null, "7d": null as number | null, "30d": null as number | null };
  for (const a of reply.peggedAssets) {
    const on = a.pegType === "peggedUSD" ? a.chainCirculating[chain] : undefined;
    const current = on?.current?.peggedUSD;
    if (typeof current !== "number") continue;
    out.amount += current;
    for (const [w, key] of Object.entries(PREVIOUS) as Array<[keyof typeof PREVIOUS, string]>) {
      const before = on![key]?.peggedUSD;
      if (typeof before === "number") out[w] = (out[w] ?? 0) + current - before;
    }
  }
  return out;
}
const chainsOf = (reply: Reply): string[] =>
  [...new Set(reply.peggedAssets.filter((a) => a.pegType === "peggedUSD").flatMap((a) => Object.keys(a.chainCirculating)))];
const supply = (r: { flows: FlowRow["flows"] }) => r.flows.supply!;

describe("cryptoFlows().chains()", () => {
  it("asks DefiLlama's stablecoins once, bounded at 8 s and 2 MB; the host joins the shared guard", async () => {
    const n = net();
    part(await cryptoFlows({ http: n.http, clock: CLOCK }).chains());
    expect(n.sent).toEqual(["https://stablecoins.llama.fi/stablecoins?includePrices=false"]);
    expect(LLAMA_URL).toBe(n.sent[0]);
    expect(n.inits).toEqual([expect.objectContaining({ timeoutMs: 8_000, maxBytes: 2 * 1024 * 1024 })]);
    expect(LLAMA_HOST).toBe("stablecoins.llama.fi");
    expect(LOCAL_HOSTS).toContain(LLAMA_HOST);
  });

  it("the 12 chains with the most dollar stablecoins, largest first; each id the name lower-cased with dashes; asOf the read's UTC date", async () => {
    const p = part(await read());
    const largest = chainsOf(LLAMA).sort((a, b) => chainOf(LLAMA, b).amount - chainOf(LLAMA, a).amount).slice(0, 12);
    expect(p.rows.map((r) => r.name)).toEqual(largest);
    expect(p.rows.map((r) => r.id)).toEqual(["ethereum", "tron", "bsc", "solana", "hyperliquid-l1", "base", "arbitrum", "polygon", "arc", "x-layer", "tempo", "plasma"]);
    expect(p).toMatchObject({ asOf: "2026-12-06", of: 12, missing: [] });
    expect(p.rows.every((r) => r.sub === undefined && Object.keys(r.flows).join() === "supply")).toBe(true);
  });

  it("Ethereum: the amount in circulation, and 1d, 7d and 30d each current less the previous figure", async () => {
    const eth = part(await read()).rows.find((r) => r.id === "ethereum")!;
    const want = chainOf(LLAMA, "Ethereum");
    expect(eth.amount).toBeCloseTo(want.amount, 2);
    expect(supply(eth)["1d"]).toBeCloseTo(want["1d"]!, 2);
    expect(supply(eth)["7d"]).toBeCloseTo(want["7d"]!, 2);
    expect(supply(eth)["30d"]).toBeCloseTo(want["30d"]!, 2);
    expect(Object.keys(supply(eth))).toEqual(["1d", "7d", "30d"]);
  });

  it("only peggedUSD assets are summed: an asset pegged to another currency adds nothing, whatever its figures", async () => {
    const usdt = LLAMA.peggedAssets.find((a) => a.symbol === "USDT")!;
    const relabelled: Reply = { peggedAssets: LLAMA.peggedAssets.map((a) => (a === usdt ? { ...a, pegType: "peggedEUR" } : a)) };
    const tron = (p: FlowPart) => p.rows.find((r) => r.id === "tron")!;
    const before = tron(part(await read()));
    const after = tron(part(await read(relabelled)));
    expect(before.amount! - after.amount!).toBeCloseTo(usdt.chainCirculating.Tron!.current!.peggedUSD!, 2);
    expect(LLAMA.peggedAssets.filter((a) => a.pegType !== "peggedUSD").map((a) => a.pegType)).toEqual(["peggedVAR", "peggedVAR"]);
  });

  it("an asset without a previous figure is not in that window's change; a chain where no asset has it is null there, never minus its current", async () => {
    const reply: Reply = { peggedAssets: [
      { symbol: "AAA", pegType: "peggedUSD", chainCirculating: {
        Alpha: { current: { peggedUSD: 100 }, circulatingPrevDay: { peggedUSD: 90 }, circulatingPrevWeek: { peggedUSD: 120 }, circulatingPrevMonth: {} },
        "Beta Chain": { current: { peggedUSD: 50 }, circulatingPrevDay: { peggedUSD: 50 }, circulatingPrevWeek: {}, circulatingPrevMonth: { peggedUSD: 10 } },
      } },
      { symbol: "BBB", pegType: "peggedUSD", chainCirculating: {
        "Beta Chain": { current: { peggedUSD: 30 }, circulatingPrevDay: { peggedUSD: 20 }, circulatingPrevWeek: {}, circulatingPrevMonth: {} },
      } },
      { symbol: "EEE", pegType: "peggedEUR", chainCirculating: {
        Alpha: { current: { peggedEUR: 1e9 }, circulatingPrevDay: { peggedEUR: 1 }, circulatingPrevWeek: { peggedEUR: 1 }, circulatingPrevMonth: { peggedEUR: 1 } },
      } },
    ] };
    const p = part(await read(reply));
    expect(p.rows).toEqual([
      { id: "alpha", name: "Alpha", amount: 100, flows: { supply: { "1d": 10, "7d": -20, "30d": null } } },
      { id: "beta-chain", name: "Beta Chain", amount: 80, flows: { supply: { "1d": 10, "7d": null, "30d": 40 } } },
    ]);
    expect(p.total).toEqual({ name: "All dollar stablecoins", amount: 180, flows: { supply: { "1d": 20, "7d": -20, "30d": 40 } } });
  });

  it("the total row sums every chain, not only the 12 drawn", async () => {
    const p = part(await read());
    const all = chainsOf(LLAMA).map((c) => chainOf(LLAMA, c));
    const sumOf = (xs: Array<number | null>): number => xs.reduce<number>((s, x) => s + (x ?? 0), 0);
    expect(all.length).toBeGreaterThan(100);
    expect(p.total!.name).toBe("All dollar stablecoins");
    expect(p.total!.amount).toBeCloseTo(sumOf(all.map((c) => c.amount)), 0);
    expect(p.total!.amount! - sumOf(p.rows.map((r) => r.amount!))).toBeGreaterThan(1e9);
    for (const w of ["1d", "7d", "30d"] as const) expect(supply(p.total!)[w]).toBeCloseTo(sumOf(all.map((c) => c[w])), 0);
  });

  it("a status other than 200, a body that does not parse, no dollar stablecoins, a thrown ask: refused in the market's words", async () => {
    const UNAVAILABLE = { code: "E_VENUE_UNREACHABLE", message: "DefiLlama is not answering: stablecoin supply cannot be read now" };
    for (const body of ["<html>", "{}", JSON.stringify({ peggedAssets: [] }), JSON.stringify({ peggedAssets: LLAMA.peggedAssets.filter((a) => a.pegType !== "peggedUSD") })]) {
      expect(refused(await read(body))).toMatchObject(UNAVAILABLE);
    }
    for (const a of [() => text("", 502), () => { throw new Error("paused"); }]) {
      expect(refused(await cryptoFlows({ http: net(a).http, clock: CLOCK }).chains())).toMatchObject(UNAVAILABLE);
    }
  });

  it("a timeout is asked once more, and the second answer is read", async () => {
    const n = net((k) => { if (k === 1) throw new Error("timeout"); return text(BODY); });
    expect(part(await cryptoFlows({ http: n.http, clock: CLOCK }).chains()).rows).toHaveLength(12);
    expect(n.sent).toHaveLength(2);
  });
});
