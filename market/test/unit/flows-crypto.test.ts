import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isRefusal, type Refusal } from "../../src/core/errors.ts";
import type { CnHttp, CnReply } from "../../src/live/cn-http.ts";
import { cryptoFlows, LLAMA_URL, SUPPLY_LEFT_OUT_MAX } from "../../src/live/flows-crypto.ts";
import type { FlowPart, FlowRow } from "../../src/live/flows.ts";
import { LLAMA_HOST, LOCAL_HOSTS } from "../../src/live/local-http.ts";

type Figure = Record<string, number>;
type Asset = { symbol: string; pegType: string; chainCirculating: Record<string, Record<string, Figure | undefined>> };
type Reply = { peggedAssets: Asset[] };
const BODY = readFileSync(new URL("../fixtures/flows/crypto-stablecoins.json", import.meta.url), "utf8");
const LLAMA = JSON.parse(BODY) as Reply;
/** the note on the chains (and the total) whose given windows count only part of their supply, named in the table's order */
const partial = (...names: string[]): string =>
  `A window's change counts only the stablecoins that have a figure at its start, for ${names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`}`;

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

/** a hand-made asset: on each chain its figure now and a day, a week and a month before (undefined: no figure, written `{}` as DefiLlama does) */
type Held = [now: number, day: number | undefined, week: number | undefined, month: number | undefined];
function asset(symbol: string, on: Record<string, Held>, pegType = "peggedUSD"): Asset {
  const fig = (n: number | undefined): Figure => (n === undefined ? {} : { [pegType]: n });
  return { symbol, pegType, chainCirculating: Object.fromEntries(Object.entries(on).map(([chain, [now, day, week, month]]) =>
    [chain, { current: fig(now), circulatingPrevDay: fig(day), circulatingPrevWeek: fig(week), circulatingPrevMonth: fig(month) }])) };
}

// ---- the figures, worked out here apart from the module -----------------------------------------------------------------------------
type W = "1d" | "7d" | "30d";
const PREVIOUS: Record<W, string> = { "1d": "circulatingPrevDay", "7d": "circulatingPrevWeek", "30d": "circulatingPrevMonth" };
const WINDOWS = Object.keys(PREVIOUS) as W[];
/** over the dollar-pegged assets on the chains `keep` passes: what is in circulation now; each window's current less the previous figure,
 * summed over the assets that have it (null when none has); and what the assets without it hold now */
function tallyOf(reply: Reply, keep: (chain: string) => boolean) {
  const t = { amount: 0, change: { "1d": null, "7d": null, "30d": null } as Record<W, number | null>, leftOut: { "1d": 0, "7d": 0, "30d": 0 } as Record<W, number> };
  for (const a of reply.peggedAssets) {
    if (a.pegType !== "peggedUSD") continue;
    for (const [chain, on] of Object.entries(a.chainCirculating)) {
      const current = on.current?.peggedUSD;
      if (!keep(chain) || typeof current !== "number") continue;
      t.amount += current;
      for (const w of WINDOWS) {
        const before = on[PREVIOUS[w]]?.peggedUSD;
        if (typeof before === "number") t.change[w] = (t.change[w] ?? 0) + current - before;
        else t.leftOut[w] += current;
      }
    }
  }
  return t;
}
const chainOf = (reply: Reply, chain: string) => tallyOf(reply, (c) => c === chain);
const chainsOf = (reply: Reply): string[] =>
  [...new Set(reply.peggedAssets.filter((a) => a.pegType === "peggedUSD").flatMap((a) => Object.keys(a.chainCirculating)))];
const largestOf = (reply: Reply): string[] => chainsOf(reply).sort((a, b) => chainOf(reply, b).amount - chainOf(reply, a).amount).slice(0, 12);
const supply = (r: { flows: FlowRow["flows"] }) => r.flows.supply!;
const rowNamed = (p: FlowPart, name: string): FlowRow => p.rows.find((r) => r.name === name)!;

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
    expect(p.rows.map((r) => r.name)).toEqual(largestOf(LLAMA));
    expect(p.rows.map((r) => r.id)).toEqual(["ethereum", "tron", "bsc", "solana", "hyperliquid-l1", "base", "arbitrum", "polygon", "arc", "x-layer", "tempo", "plasma"]);
    expect(p).toMatchObject({ asOf: "2026-12-06", of: 12, missing: [] });
    expect(p.rows.every((r) => r.sub === undefined && Object.keys(r.flows).join() === "supply")).toBe(true);
  });

  it("Ethereum: the amount in circulation, and 1d, 7d and 30d each current less the previous figure", async () => {
    const eth = part(await read()).rows.find((r) => r.id === "ethereum")!;
    const want = chainOf(LLAMA, "Ethereum");
    expect(WINDOWS.map((w) => want.leftOut[w])).toEqual([0, 0, 0]);
    expect(eth.amount).toBeCloseTo(want.amount, 2);
    for (const w of WINDOWS) expect(supply(eth)[w]).toBeCloseTo(want.change[w]!, 2);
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

  it("a window no asset has a figure for is null, with no note, never minus its current", async () => {
    const p = part(await read({ peggedAssets: [asset("AAA", { Alpha: [100, 90, 120, undefined] }), asset("EEE", { Alpha: [1e9, 1, 1, 1] }, "peggedEUR")] }));
    expect(p.rows).toEqual([{ id: "alpha", name: "Alpha", amount: 100, flows: { supply: { "1d": 10, "7d": -20, "30d": null } } }]);
    expect(p.total).toEqual({ name: "All dollar stablecoins", amount: 100, flows: { supply: { "1d": 10, "7d": -20, "30d": null } } });
    expect(p.notes).toEqual([]);
  });

  it("an asset holding 25% of a chain's supply has no figure a month before: the chain's 30d is not given and a note says so; the total, under 5% left out, gives its own and says it counts only the coins with a figure", async () => {
    const p = part(await read({ peggedAssets: [
      asset("AAA", { Alpha: [75, 70, 60, 50], Big: [10_000, 9_000, 8_000, 7_000] }),
      asset("BBB", { Alpha: [25, 20, 10, undefined] }),
    ] }));
    expect(p.rows).toEqual([
      { id: "big", name: "Big", amount: 10_000, flows: { supply: { "1d": 1_000, "7d": 2_000, "30d": 3_000 } } },
      { id: "alpha", name: "Alpha", amount: 100, flows: { supply: { "1d": 10, "7d": 30, "30d": null } } },
    ]);
    // the total leaves out 25 of 10,100 a month back: its 30d is the change of the rest
    expect(p.total).toEqual({ name: "All dollar stablecoins", amount: 10_100, flows: { supply: { "1d": 1_010, "7d": 2_030, "30d": 3_025 } } });
    // Alpha's only window that left something out is not given, so the note names the total alone
    expect(p.notes).toEqual(["Alpha's 30d change is not given: 25% of its supply has no figure a month before", partial("All dollar stablecoins")]);
  });

  it("an asset holding 2% of a chain's supply has no figure: the window is the others' change, and one note names the chains and the total it applies to", async () => {
    const p = part(await read({ peggedAssets: [
      asset("AAA", { Alpha: [98, 90, 80, 70], Beta: [49, 50, 40, 30] }),
      asset("BBB", { Alpha: [2, 1, undefined, undefined], Beta: [1, 1, 1, undefined] }),
    ] }));
    expect(p.rows).toEqual([
      { id: "alpha", name: "Alpha", amount: 100, flows: { supply: { "1d": 9, "7d": 18, "30d": 28 } } },
      { id: "beta", name: "Beta", amount: 50, flows: { supply: { "1d": -1, "7d": 9, "30d": 19 } } },
    ]);
    expect(p.total).toEqual({ name: "All dollar stablecoins", amount: 150, flows: { supply: { "1d": 8, "7d": 27, "30d": 47 } } });
    expect(p.notes).toEqual([partial("Alpha", "Beta", "All dollar stablecoins")]);
  });

  it("chains where every asset has every figure have no note", async () => {
    const p = part(await read({ peggedAssets: [asset("AAA", { Alpha: [100, 90, 80, 70] }), asset("BBB", { Alpha: [50, 50, 50, 50], Beta: [10, 5, 5, 5] })] }));
    expect(p.rows.map((r) => supply(r))).toEqual([{ "1d": 10, "7d": 20, "30d": 30 }, { "1d": 5, "7d": 5, "30d": 5 }]);
    expect(p.notes).toEqual([]);
  });

  it("the bound is exactly 5%: 5% left out still gives the window, just over does not", async () => {
    expect(SUPPLY_LEFT_OUT_MAX).toBe(0.05);
    const at = part(await read({ peggedAssets: [asset("AAA", { Alpha: [95, 95, 95, 90] }), asset("BBB", { Alpha: [5, 5, 5, undefined] })] }));
    expect(supply(at.rows[0]!)["30d"]).toBe(5);
    expect(supply(at.total!)["30d"]).toBe(5);
    expect(at.notes).toEqual([partial("Alpha", "All dollar stablecoins")]);
    const over = part(await read({ peggedAssets: [asset("AAA", { Alpha: [94.99, 94.99, 94.99, 90] }), asset("BBB", { Alpha: [5.01, 5.01, 5.01, undefined] })] }));
    expect(supply(over.rows[0]!)["30d"]).toBeNull();
    expect(supply(over.total!)["30d"]).toBeNull();
    expect(over.notes).toEqual([
      "Alpha's 30d change is not given: 5% of its supply has no figure a month before",
      "All dollar stablecoins' 30d change is not given: 5% of its supply has no figure a month before",
    ]);
  });

  it("notes speak of the twelve drawn chains and the total alone: a thirteenth chain short of figures has none, the total short of them has its own", async () => {
    const twelve = Object.fromEntries(Array.from({ length: 12 }, (_, i): [string, Held] => [`C${String(i + 1).padStart(2, "0")}`, [100, 100, 100, 100]]));
    const p = part(await read({ peggedAssets: [
      asset("AAA", { ...twelve, Thirteen: [0.5, 0.5, 0.5, 0.5] }),
      asset("BBB", { Thirteen: [99, 99, 99, undefined] }),
    ] }));
    expect(p.rows.map((r) => r.name)).toEqual(Object.keys(twelve));
    // 99 of 1,299.5 has no figure a month before: 7.6%, over the bound for the total
    expect(supply(p.total!)).toEqual({ "1d": 0, "7d": 0, "30d": null });
    expect(p.notes).toEqual(["All dollar stablecoins' 30d change is not given: 8% of its supply has no figure a month before"]);
  });

  it("the fixture: Tempo's 30d is not given (an asset with no figure a month before holds a quarter of it); the other drawn windows are, some counting only part", async () => {
    const p = part(await read());
    const drawn = largestOf(LLAMA).flatMap((chain) => {
      const t = chainOf(LLAMA, chain);
      return WINDOWS.map((w) => ({ chain, w, share: t.leftOut[w] / t.amount, change: t.change[w] }));
    });
    const over = drawn.filter((d) => d.share > 0.05);
    expect(over.map((d) => `${d.chain} ${d.w}`)).toEqual(["Tempo 30d"]);
    expect(Math.round(over[0]!.share * 100)).toBe(26);
    const all = tallyOf(LLAMA, () => true);
    expect(WINDOWS.every((w) => all.leftOut[w] / all.amount <= 0.05)).toBe(true);
    expect(drawn.some((d) => d.share > 0 && d.share <= 0.05)).toBe(true);
    // the note on what was left out names each drawn chain with a window given short of part of its supply, then the total
    const short = largestOf(LLAMA).filter((chain) => drawn.some((d) => d.chain === chain && d.share > 0 && d.share <= 0.05));
    expect(short.length).toBeGreaterThan(0);
    expect(WINDOWS.some((w) => all.leftOut[w] > 0)).toBe(true);
    expect(p.notes).toEqual([`Tempo's 30d change is not given: ${Math.round(over[0]!.share * 100)}% of its supply has no figure a month before`, partial(...short, "All dollar stablecoins")]);
    expect(supply(rowNamed(p, "Tempo"))["30d"]).toBeNull();
    for (const d of drawn.filter((x) => x.share <= 0.05)) expect(supply(rowNamed(p, d.chain))[d.w], `${d.chain} ${d.w}`).toBeCloseTo(d.change!, 2);
  });

  it("the total row is every chain together, not only the 12 drawn", async () => {
    const p = part(await read());
    const all = tallyOf(LLAMA, () => true);
    expect(chainsOf(LLAMA).length).toBeGreaterThan(100);
    expect(p.total!.name).toBe("All dollar stablecoins");
    expect(p.total!.amount).toBeCloseTo(all.amount, 0);
    expect(p.total!.amount! - p.rows.reduce((s, r) => s + r.amount!, 0)).toBeGreaterThan(1e9);
    for (const w of WINDOWS) expect(supply(p.total!)[w]).toBeCloseTo(all.change[w]!, 0);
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
