/** FLOWS' ONE SOURCE (flows-source.ts): the five source modules turned into one table an ask — over fake modules, a fake clock and a short
 * wait. What each module reads of its host is its own test's (flows-eastmoney, flows-us, flows-tw, flows-kr, flows-crypto). */
import { describe, expect, it } from "vitest";
import { isRefusal, type Refusal } from "../../src/core/errors.ts";
import { emUnavailable } from "../../src/live/eastmoney.ts";
import type { UsEstimate } from "../../src/live/flows-eastmoney.ts";
import { flowsSource, NAME_MOST, REFUSAL_KEEP_MS, SSGA_KEEP_MS, SSGA_NONE_KEEP_MS, SSGA_PARTIAL_KEEP_MS } from "../../src/live/flows-source.ts";
import { US_SECTOR_FUNDS, type FundCreations } from "../../src/live/flows-us.ts";
import { FLOW_METHOD, type FlowAsk, type FlowPart, type FlowRow, type FlowTable } from "../../src/live/flows.ts";
import { no } from "../../src/refuse.ts";

type Deps = Parameters<typeof flowsSource>[0];
type Funds = { got: Map<string, FundCreations>; missing: string[] };
type Estimates = { estimates: Map<string, UsEstimate>; asOf: string };

const MIN = 60_000, HOUR = 3_600_000;
/** a Friday, inside China A's session (10:00 in Shanghai), before Korea's lunch-free close, at night in New York */
const FRI_CN = Date.parse("2026-12-04T02:00:00Z");
/** a Saturday: every market closed */
const SAT = Date.parse("2026-12-05T12:00:00Z");

// ---- the parts the fakes answer --------------------------------------------------------------------------------------------------
/** the eleven funds' creations: 1d rising with the table's order, 5d in another order, one 20d not given */
const FUNDS: Array<[string, FundCreations]> = US_SECTOR_FUNDS.map((f, i) => [f.ticker, {
  asOf: "2026-12-03", nav: 100 + i, assets: (i + 1) * 1e10,
  d1: i * 1e6, d5: (((i * 7) % 11) - 5) * 1e7, d20: i === 4 ? null : (i - 5) * 1e8,
}]);
const fundsOf = (drop: string[] = []): Funds => ({ got: new Map(FUNDS.filter(([t]) => !drop.includes(t))), missing: drop });
const ESTIMATES: Estimates = {
  asOf: "2026-12-04",
  estimates: new Map(US_SECTOR_FUNDS.map((f, i) => [f.ticker, { main: (5 - i) * 1e6, share: 5 - i, changePct: i / 10, turnover: (i + 1) * 1e8 }])),
};
const CN_SECTORS: FlowPart = {
  asOf: "2026-12-04", of: 31, missing: ["综合"],
  rows: [
    { id: "BK0433", name: "农林牧渔", flows: { estimate: { "1d": -2e8, "5d": 3e8, "10d": null, ofTurnover: -1.2 } } },
    { id: "BK1201", name: "电子", flows: { estimate: { "1d": 9e8, "5d": -1e8, "10d": 2e9, ofTurnover: 2.5 } } },
    { id: "BK0479", name: "钢铁", flows: { estimate: { "1d": null, "5d": 1e8, "10d": 1e9, ofTurnover: null } } },
    { id: "BK0478", name: "有色金属", flows: { estimate: { "1d": 1e8, "5d": 5e8, "10d": -3e9, ofTurnover: 0.4 } } },
  ],
};
const STOCKS: FlowPart = { asOf: "2026-12-04", of: null, missing: [], rows: [{ id: "600519", name: "贵州茅台", flows: { estimate: { "1d": 5e8, "5d": null, "10d": null } }, opens: { venue: "china", symbol: "600519" } }] };
const SOUTHBOUND: FlowPart = {
  asOf: "2026-12-04", of: 2, missing: [],
  rows: [
    { id: "southbound-sh", name: "Southbound · Shanghai", flows: { southbound: { "1d": 1e8 } } },
    { id: "southbound-sz", name: "Southbound · Shenzhen", flows: { southbound: { "1d": 9e8 } } },
  ],
};
const TW_TOTAL = { name: "All listed companies", flows: { institutions: { "1d": 1.5e9 } } };
const TW_SECTORS: FlowPart = {
  asOf: "2026-12-04", of: 3, missing: ["其他業"], total: TW_TOTAL, notes: ["272 of TWSE's rows are not listed companies with an industry (ETFs and the like) and are left out"],
  rows: [
    { id: "01", name: "水泥工業", flows: { institutions: { "1d": -5e8 } }, parts: { foreign: -4e8, trusts: 0, dealers: -1e8 } },
    { id: "24", name: "半導體業", flows: { institutions: { "1d": 2e9 } }, parts: { foreign: 1.5e9, trusts: 3e8, dealers: 2e8 } },
  ],
};
const KR: FlowPart = {
  asOf: "2026-12-04", of: 3, missing: [],
  rows: [
    { id: "individuals", name: "Individuals", flows: { investors: { "1d": -4.142e11 } } },
    { id: "foreigners", name: "Foreigners", flows: { investors: { "1d": -1.0079e12 } } },
    { id: "institutions", name: "Institutions", flows: { investors: { "1d": 4.706e11 } } },
  ],
};
const CHAINS: FlowPart = {
  asOf: "2026-12-05", of: 3, missing: [], notes: ["A window's change counts only the stablecoins that have a figure at its start, for Tron"],
  total: { name: "All dollar stablecoins", amount: 3e11, flows: { supply: { "1d": 1e8, "7d": 2e9, "30d": 5e9 } } },
  rows: [
    { id: "ethereum", name: "Ethereum", amount: 1.6e11, flows: { supply: { "1d": 5e7, "7d": -1e9, "30d": 3e9 } } },
    { id: "tron", name: "Tron", amount: 8e10, flows: { supply: { "1d": -2e7, "7d": 2e9, "30d": null } } },
    { id: "solana", name: "Solana", amount: 1.2e10, flows: { supply: { "1d": 1e6, "7d": 5e8, "30d": 1e9 } } },
  ],
};

// ---- the fakes ---------------------------------------------------------------------------------------------------------------------
type Answers = {
  cnSectors?: () => Promise<FlowPart | Refusal>; cnStocks?: () => Promise<FlowPart | Refusal>; hkStocks?: () => Promise<FlowPart | Refusal>;
  usEstimates?: () => Promise<Estimates | Refusal>; southbound?: () => Promise<FlowPart | Refusal>; funds?: () => Promise<Funds>;
  twSectors?: () => Promise<FlowPart | Refusal>; twStocks?: () => Promise<FlowPart | Refusal>; kr?: () => Promise<FlowPart | Refusal>;
  crypto?: () => Promise<FlowPart | Refusal>;
};
/** the source over fake modules that count what they are asked, a clock the test moves and a short wait */
function fake(o: Answers = {}, start = FRI_CN, waitMs = 1_000) {
  const asked: string[] = [];
  const clock = { now: start };
  const as = <T>(name: string, f: () => Promise<T>) => () => { asked.push(name); return f(); };
  const deps: Deps = {
    eastmoney: {
      cnSectors: as("cnSectors", o.cnSectors ?? (async () => CN_SECTORS)),
      cnStocks: (a) => as(`cnStocks ${a.window} ${a.sort}`, o.cnStocks ?? (async () => STOCKS))(),
      hkStocks: (a) => as(`hkStocks ${a.window} ${a.sort}`, o.hkStocks ?? (async () => STOCKS))(),
      usEstimates: (tickers) => as(`usEstimates ${tickers.join(",")}`, o.usEstimates ?? (async () => ESTIMATES))(),
      southbound: as("southbound", o.southbound ?? (async () => SOUTHBOUND)),
    },
    us: { funds: as("funds", o.funds ?? (async () => fundsOf())) },
    tw: { sectors: as("twSectors", o.twSectors ?? (async () => TW_SECTORS)), stocks: (a) => as(`twStocks ${a.sort} ${a.limit}`, o.twStocks ?? (async () => STOCKS))() },
    kr: { market: as("kr", o.kr ?? (async () => KR)) },
    crypto: { chains: as("crypto", o.crypto ?? (async () => CHAINS)) },
    clock: () => clock.now,
    waitMs,
  };
  const source = flowsSource(deps);
  const count = (prefix: string): number => asked.filter((a) => a.startsWith(prefix)).length;
  return { source, asked, clock, count };
}
const ask = (a: Partial<FlowAsk> & Pick<FlowAsk, "region" | "unit">): FlowAsk => ({ sort: "in", limit: 30, ...a });
const table = (v: FlowTable | Refusal): FlowTable => { if (isRefusal(v)) throw new Error(`refused: ${v.message}`); return v; };
const refused = (v: FlowTable | Refusal): Refusal => { if (!isRefusal(v)) throw new Error("answered"); return v; };
function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}
const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("flowsSource: the US sector table", () => {
  const sectorOf = new Map(US_SECTOR_FUNDS.map((f) => [f.ticker, f.name]));
  const fundOf = new Map(FUNDS);

  it("eleven rows named by sector, creations then the estimate, sorted by creations at the asked window, each opening its fund", async () => {
    const t = table(await fake().source.table(ask({ region: "us", unit: "sector", window: "5d" })));
    expect(t).toMatchObject({ region: "us", unit: "sector", currency: "USD", window: "5d", windows: ["1d", "5d", "20d"], sort: "in", read: { rows: 11, of: 11 } });
    expect(t.read.missing).toBeUndefined();
    expect(t.measures).toEqual([
      { id: "creations", method: FLOW_METHOD.creations, source: "State Street", asOf: "2026-12-03" },
      { id: "estimate", method: FLOW_METHOD.estimate, source: "Eastmoney · delayed", asOf: "2026-12-04" },
    ]);
    expect(t.rows).toHaveLength(11);
    const byFive = [...FUNDS].sort((a, b) => b[1].d5! - a[1].d5!).map(([ticker]) => ticker);
    expect(t.rows.map((r) => r.id)).toEqual(byFive);
    for (const r of t.rows) {
      const c = fundOf.get(r.id)!;
      const e = ESTIMATES.estimates.get(r.id)!;
      expect(r.name).toBe(sectorOf.get(r.id));
      expect(r.opens).toEqual({ venue: "cboe", symbol: r.id });
      expect(r.flows.creations).toEqual({ "1d": c.d1, "5d": c.d5, "20d": c.d20, ofAssets: expect.closeTo((c.d5! / c.assets) * 100, 4) });
      expect(r.flows.estimate).toEqual({ "1d": e.main, ofTurnover: e.share });
      expect([r.changePct, r.turnover]).toEqual([e.changePct, e.turnover]);
    }
    expect(t.notes).toEqual([]);
  });

  it("out, and the 20d window: the largest outflow first, a fund without the window's figure last and its share of assets null", async () => {
    const t = table(await fake().source.table(ask({ region: "us", unit: "sector", window: "20d", sort: "out" })));
    expect(t.rows.map((r) => r.id)).toEqual(["XLK", "XLF", "XLE", "XLV", "XLP", "XLI", "XLB", "XLU", "XLRE", "XLC", "XLY"]);
    expect(t.rows[10]!.flows.creations).toMatchObject({ "20d": null, ofAssets: null });
  });

  it("the window defaults to the table's first", async () => {
    const t = table(await fake().source.table(ask({ region: "us", unit: "sector" })));
    expect(t.window).toBe("1d");
    expect(t.rows[0]!.id).toBe("XLC");
  });

  it("with the estimate refused the table still answers its first measure: no row has an estimate, one measure, and a note says whose was not read", async () => {
    const t = table(await fake({ usEstimates: async () => emUnavailable() }).source.table(ask({ region: "us", unit: "sector" })));
    expect(t.rows).toHaveLength(11);
    expect(t.rows.some((r) => r.flows.estimate !== undefined || r.changePct !== undefined)).toBe(false);
    expect(t.measures.map((m) => m.id)).toEqual(["creations"]);
    expect(t.notes).toEqual(["Eastmoney's estimate was not read"]);
  });

  it("asks the estimate for the eleven funds in one ask", async () => {
    const f = fake();
    await f.source.table(ask({ region: "us", unit: "sector" }));
    expect(f.asked.filter((a) => a.startsWith("usEstimates"))).toEqual([`usEstimates ${US_SECTOR_FUNDS.map((x) => x.ticker).join(",")}`]);
  });

  it("three funds missing: eight rows of eleven, the three named by sector", async () => {
    const t = table(await fake({ funds: async () => fundsOf(["XLE", "XLU", "XLC"]) }).source.table(ask({ region: "us", unit: "sector" })));
    expect(t.read).toEqual({ rows: 8, of: 11, missing: ["Energy", "Utilities", "Communication services"] });
    expect(t.rows.map((r) => r.id)).not.toContain("XLE");
  });

  it("a fund whose file is older than the rest is said, and the measure is as of the latest", async () => {
    const older = new Map(FUNDS);
    older.set("XLRE", { ...older.get("XLRE")!, asOf: "2026-12-02" });
    const t = table(await fake({ funds: async () => ({ got: older, missing: [] }) }).source.table(ask({ region: "us", unit: "sector" })));
    expect(t.measures[0]!.asOf).toBe("2026-12-03");
    expect(t.notes).toEqual(["State Street's file for Real estate is as of 2026-12-02"]);
  });

  it("no fund read at all: refused in State Street's words, and that read kept 15 minutes, so the files are not asked on every beat", async () => {
    expect(SSGA_NONE_KEEP_MS).toBe(15 * MIN);
    const f = fake({ funds: async () => fundsOf(US_SECTOR_FUNDS.map((x) => x.ticker)) });
    const r = refused(await f.source.table(ask({ region: "us", unit: "sector" })));
    expect(r).toMatchObject({ code: "E_VENUE_UNREACHABLE", venue: "State Street", message: "State Street is not answering: US sector flows cannot be read now" });
    f.clock.now += 15 * MIN - 1_000;
    expect(refused(await f.source.table(ask({ region: "us", unit: "sector", window: "20d", sort: "out" })))).toEqual(r);
    expect(f.count("funds")).toBe(1);
    f.clock.now += 1_000;
    await f.source.table(ask({ region: "us", unit: "sector" }));
    expect(f.count("funds")).toBe(2);
    // a read that throws is no fund read, and kept the same
    const t = fake({ funds: async () => { throw new Error("socket hang up"); } });
    expect(refused(await t.source.table(ask({ region: "us", unit: "sector" })))).toEqual(r);
    t.clock.now += 15 * MIN - 1_000;
    await t.source.table(ask({ region: "us", unit: "sector" }));
    expect(t.count("funds")).toBe(1);
  });

  it("files whose latest dates differ are kept the hour a read that missed a fund is, not 6 h", async () => {
    const older = new Map(FUNDS);
    older.set("XLRE", { ...older.get("XLRE")!, asOf: "2026-12-02" });
    const f = fake({ funds: async () => ({ got: older, missing: [] }) });
    await f.source.table(ask({ region: "us", unit: "sector" }));
    f.clock.now += SSGA_PARTIAL_KEEP_MS - 1_000;
    await f.source.table(ask({ region: "us", unit: "sector" }));
    expect(f.count("funds")).toBe(1);
    f.clock.now += 1_000;
    await f.source.table(ask({ region: "us", unit: "sector" }));
    expect(f.count("funds")).toBe(2);
  });

  it("the estimate refused is kept a minute: the table answers its creations, and Eastmoney is not asked again inside it", async () => {
    const f = fake({ usEstimates: async () => emUnavailable() }, Date.parse("2026-12-04T15:00:00Z"));
    await f.source.table(ask({ region: "us", unit: "sector" }));
    f.clock.now += REFUSAL_KEEP_MS - 1_000;
    const t = table(await f.source.table(ask({ region: "us", unit: "sector", window: "5d" })));
    expect([t.measures.map((m) => m.id), t.notes]).toEqual([["creations"], ["Eastmoney's estimate was not read"]]);
    expect(f.count("usEstimates")).toBe(1);
    f.clock.now += 1_000;
    await f.source.table(ask({ region: "us", unit: "sector" }));
    expect(f.count("usEstimates")).toBe(2);
  });

  it("a fund whose shares were split: the windows withheld for it null, and one note naming the fund, the day and the windows", async () => {
    const split = new Map(FUNDS);
    split.set("XLK", { ...split.get("XLK")!, d5: null, d20: null, split: { on: "2026-12-01", windows: ["5d", "20d"] } });
    split.set("XLE", { ...split.get("XLE")!, d1: null, d5: null, d20: null, split: { on: "2026-12-03", windows: ["1d", "5d", "20d"] } });
    split.set("XLU", { ...split.get("XLU")!, d20: null, split: { on: "2026-11-10", windows: ["20d"] } });
    const t = table(await fake({ funds: async () => ({ got: split, missing: [] }) }).source.table(ask({ region: "us", unit: "sector" })));
    expect(t.notes).toEqual([
      "XLK's shares were split on 2026-12-01: its 5d and 20d figures are not given",
      "XLE's shares were split on 2026-12-03: its 1d, 5d and 20d figures are not given",
      "XLU's shares were split on 2026-11-10: its 20d figure is not given",
    ]);
    expect(t.rows.find((r) => r.id === "XLK")!.flows.creations).toMatchObject({ "1d": FUNDS[0]![1].d1, "5d": null, "20d": null });
    // a row without the window's figure sorts last
    expect(t.rows.at(-1)!.id).toBe("XLE");
  });

  it("State Street's files are kept 6 h whatever the window or sort; a read that missed a fund an hour", async () => {
    expect([SSGA_KEEP_MS, SSGA_PARTIAL_KEEP_MS]).toEqual([6 * HOUR, HOUR]);
    const f = fake();
    await f.source.table(ask({ region: "us", unit: "sector" }));
    await f.source.table(ask({ region: "us", unit: "sector", window: "20d", sort: "out" }));
    f.clock.now += 6 * HOUR - 1_000;
    await f.source.table(ask({ region: "us", unit: "sector" }));
    expect(f.count("funds")).toBe(1);
    f.clock.now += 1_000;
    await f.source.table(ask({ region: "us", unit: "sector" }));
    expect(f.count("funds")).toBe(2);

    const p = fake({ funds: async () => fundsOf(["XLE"]) });
    await p.source.table(ask({ region: "us", unit: "sector" }));
    p.clock.now += HOUR - 1_000;
    await p.source.table(ask({ region: "us", unit: "sector" }));
    expect(p.count("funds")).toBe(1);
    p.clock.now += 1_000;
    await p.source.table(ask({ region: "us", unit: "sector" }));
    expect(p.count("funds")).toBe(2);
  });

  it("the estimate is kept 60 s in New York's session", async () => {
    const f = fake({}, Date.parse("2026-12-04T15:00:00Z"));
    await f.source.table(ask({ region: "us", unit: "sector" }));
    f.clock.now += 59_000;
    await f.source.table(ask({ region: "us", unit: "sector" }));
    expect(f.count("usEstimates")).toBe(1);
    f.clock.now += 1_000;
    await f.source.table(ask({ region: "us", unit: "sector" }));
    expect(f.count("usEstimates")).toBe(2);
  });
});

describe("flowsSource: the one-measure tables", () => {
  it("cn/sector: the estimate, its rows sorted by the asked window, a row without the figure last; read.missing from the part", async () => {
    const t = table(await fake().source.table(ask({ region: "cn", unit: "sector" })));
    expect(t).toMatchObject({ region: "cn", unit: "sector", currency: "CNY", window: "1d", windows: ["1d", "5d", "10d"], sort: "in" });
    expect(t.measures).toEqual([{ id: "estimate", method: FLOW_METHOD.estimate, source: "Eastmoney · delayed", asOf: "2026-12-04" }]);
    expect(t.rows.map((r) => r.id)).toEqual(["BK1201", "BK0478", "BK0433", "BK0479"]);
    expect(t.read).toEqual({ rows: 4, of: 31, missing: ["综合"] });
    expect(t.notes).toEqual([]);
    const ten = table(await fake().source.table(ask({ region: "cn", unit: "sector", window: "10d", sort: "out" })));
    expect(ten.rows.map((r) => r.id)).toEqual(["BK0478", "BK0479", "BK1201", "BK0433"]);
  });

  it("a stock table's part has no count: of is null, and the ask's window and sort reach the module (its limit is the source's to cut)", async () => {
    const f = fake();
    const t = table(await f.source.table(ask({ region: "cn", unit: "stock", window: "5d", sort: "out", limit: 10 })));
    expect(t.read).toEqual({ rows: 1, of: null });
    expect(f.asked).toEqual(["cnStocks 5d out"]);
    await f.source.table(ask({ region: "hk", unit: "stock", limit: 50 }));
    expect(f.asked[1]).toBe("hkStocks 1d in");
    expect(table(await f.source.table(ask({ region: "hk", unit: "stock" }))).currency).toBe("HKD");
  });

  it("a stock table is its part's rows sorted at the window, a row without the figure last whatever Eastmoney's order, then cut to the limit", async () => {
    // as Eastmoney might answer an ascending ask: the blank shares first
    const share = (id: string, d1: number | null): FlowRow => ({ id, name: id, flows: { estimate: { "1d": d1, "5d": null, "10d": null } } });
    const blankFirst: FlowPart = { asOf: "2026-12-04", of: null, missing: [], rows: [share("a", null), share("b", null), share("c", -5e7), share("d", -1e7), share("e", -9e7), share("f", 2e7)] };
    const f = fake({ cnStocks: async () => blankFirst, hkStocks: async () => blankFirst });
    const out = table(await f.source.table(ask({ region: "cn", unit: "stock", sort: "out", limit: 3 })));
    expect(out.rows.map((r) => r.id)).toEqual(["e", "c", "d"]);
    expect(out.read).toEqual({ rows: 3, of: null });
    // every limit of one window and sort is cut from the one part, read once
    const all = table(await f.source.table(ask({ region: "cn", unit: "stock", sort: "out", limit: 100 })));
    expect(all.rows.map((r) => r.id)).toEqual(["e", "c", "d", "f", "a", "b"]);
    expect(table(await f.source.table(ask({ region: "cn", unit: "stock", sort: "in", limit: 2 }))).rows.map((r) => r.id)).toEqual(["f", "d"]);
    expect(f.asked).toEqual(["cnStocks 1d out", "cnStocks 1d in"]);
    expect(table(await f.source.table(ask({ region: "hk", unit: "stock", limit: 1 }))).rows.map((r) => r.id)).toEqual(["f"]);
    // the part's notes pass on
    const noted = fake({ cnStocks: async () => ({ ...blankFirst, notes: ["Eastmoney gave no 10d figure for any of these shares"] }) });
    expect(table(await noted.source.table(ask({ region: "cn", unit: "stock", window: "10d" }))).notes).toEqual(["Eastmoney gave no 10d figure for any of these shares"]);
  });

  it("a name from a source is cut to 80 characters: a row's name, its sub and its lead's, and a total's", async () => {
    expect(NAME_MOST).toBe(80);
    const long = (c: string): string => c.repeat(200);
    const part: FlowPart = {
      ...CN_SECTORS, total: { name: long("T"), flows: {} },
      rows: [{ ...CN_SECTORS.rows[0]!, name: long("名"), sub: long("s"), lead: { id: "600519", name: long("L") } }, CN_SECTORS.rows[1]!],
    };
    const t = table(await fake({ cnSectors: async () => part }).source.table(ask({ region: "cn", unit: "sector", sort: "out" })));
    const row = t.rows.find((r) => r.id === "BK0433")!;
    expect([row.name, row.sub, row.lead]).toEqual([long("名").slice(0, 80), long("s").slice(0, 80), { id: "600519", name: long("L").slice(0, 80) }]);
    expect(t.total!.name).toBe(long("T").slice(0, 80));
    // a name inside the bound is the source's, and the part kept is not changed
    expect(t.rows.find((r) => r.id === "BK1201")!.name).toBe("电子");
    expect(part.rows[0]!.name).toHaveLength(200);
    // counted in characters, not code units: a name of astral characters is cut whole
    const astral = fake({ cnSectors: async () => ({ ...CN_SECTORS, rows: [{ ...CN_SECTORS.rows[0]!, name: "\u{1F600}".repeat(100) }] }) });
    expect([...table(await astral.source.table(ask({ region: "cn", unit: "sector" }))).rows[0]!.name]).toHaveLength(80);
  });

  it("hk/market and kr/market keep the part's own order; they are not rankings", async () => {
    const hk = table(await fake().source.table(ask({ region: "hk", unit: "market", sort: "out" })));
    expect(hk.rows.map((r) => r.id)).toEqual(["southbound-sh", "southbound-sz"]);
    expect(hk.measures).toEqual([{ id: "southbound", method: FLOW_METHOD.southbound, source: "Eastmoney", asOf: "2026-12-04" }]);
    const kr = table(await fake().source.table(ask({ region: "kr", unit: "market" })));
    expect(kr.rows.map((r) => r.id)).toEqual(["individuals", "foreigners", "institutions"]);
    expect(kr).toMatchObject({ currency: "KRW", measures: [{ id: "investors", source: "Naver" }], read: { rows: 3, of: 3 } });
  });

  it("hk/market asked out answers sort in, its legs in the part's order: an unranked table answers \"in\" whatever was asked", async () => {
    const hk = table(await fake().source.table(ask({ region: "hk", unit: "market", sort: "out" })));
    expect(hk.sort).toBe("in");
    expect(hk.rows.map((r) => r.id)).toEqual(["southbound-sh", "southbound-sz"]);
  });

  it("kr/market asked out answers sort in, its types in the part's order: an unranked table answers \"in\" whatever was asked", async () => {
    const kr = table(await fake().source.table(ask({ region: "kr", unit: "market", sort: "out" })));
    expect(kr.sort).toBe("in");
    expect(kr.rows.map((r) => r.id)).toEqual(["individuals", "foreigners", "institutions"]);
  });

  it("a ranked table answers the sort it was asked", async () => {
    expect(table(await fake().source.table(ask({ region: "crypto", unit: "chain", sort: "out" }))).sort).toBe("out");
  });

  it("tw and crypto: the total and the part's notes pass through unchanged; the chains are sorted by the asked window", async () => {
    const tw = table(await fake().source.table(ask({ region: "tw", unit: "sector" })));
    expect(tw.rows.map((r) => r.id)).toEqual(["24", "01"]);
    expect(tw.rows[0]!.parts).toEqual({ foreign: 1.5e9, trusts: 3e8, dealers: 2e8 });
    expect(tw).toMatchObject({ currency: "TWD", total: TW_TOTAL, notes: TW_SECTORS.notes, read: { rows: 2, of: 3, missing: ["其他業"] }, measures: [{ id: "institutions", source: "TWSE" }] });
    const c = table(await fake().source.table(ask({ region: "crypto", unit: "chain", window: "7d" })));
    expect(c.rows.map((r) => r.id)).toEqual(["tron", "solana", "ethereum"]);
    expect(c.rows.map((r: FlowRow) => r.amount)).toEqual([8e10, 1.2e10, 1.6e11]);
    expect(c).toMatchObject({ currency: "USD", window: "7d", windows: ["1d", "7d", "30d"], total: CHAINS.total, notes: CHAINS.notes });
  });

  it("a unit the region does not have is refused in words that name the ones it has", async () => {
    const f = fake();
    expect(refused(await f.source.table(ask({ region: "us", unit: "stock" })))).toMatchObject({ code: "E_MARKET_BAD_REQUEST", message: "flows in us are by sector" });
    expect(refused(await f.source.table(ask({ region: "kr", unit: "sector" }))).message).toBe("flows in kr are by market");
    expect(refused(await f.source.table(ask({ region: "cn", unit: "sector", window: "20d" }))).message).toBe("the cn sector table's windows are 1d, 5d, 10d");
    expect(f.asked).toEqual([]);
  });

  it("a part that refuses is the table's refusal: Eastmoney's bare words name what cannot be read, any other passes unchanged", async () => {
    const em = { cnSectors: async () => emUnavailable(), cnStocks: async () => emUnavailable(), hkStocks: async () => emUnavailable(), southbound: async () => emUnavailable() };
    const f = fake(em);
    for (const [region, unit, what] of [["cn", "sector", "A-share flows"], ["cn", "stock", "A-share flows"], ["hk", "stock", "Hong Kong's flows"], ["hk", "market", "Hong Kong's flows"]] as const) {
      expect(refused(await f.source.table(ask({ region, unit })))).toMatchObject({ code: "E_VENUE_UNREACHABLE", venue: "Eastmoney", message: `Eastmoney is not answering: ${what} cannot be read now` });
    }
    const notOut = no("E_VENUE_UNREACHABLE", { venue: "TWSE", message: "TWSE has not published the institutions' table for 2026-12-07 yet" });
    expect(refused(await fake({ twSectors: async () => notOut }).source.table(ask({ region: "tw", unit: "sector" })))).toEqual(notOut);
    const naver = no("E_VENUE_UNREACHABLE", { venue: "Naver", message: "Naver is not answering: Korea's flows cannot be read now" });
    expect(refused(await fake({ kr: async () => naver }).source.table(ask({ region: "kr", unit: "market" })))).toEqual(naver);
  });

  it("a part that throws is refused in the market's words, never the thrown message", async () => {
    const r = refused(await fake({ crypto: async () => { throw new Error("ECONNRESET at 10.0.0.1"); } }).source.table(ask({ region: "crypto", unit: "chain" })));
    expect(r).toMatchObject({ code: "E_VENUE_UNREACHABLE", venue: "DefiLlama", message: "DefiLlama is not answering: stablecoin supply cannot be read now" });
  });
});

describe("flowsSource: the keeps", () => {
  it("Eastmoney's table, in China A's session: the same ask twice reads once; past 60 s it reads again", async () => {
    const f = fake();
    await f.source.table(ask({ region: "cn", unit: "sector" }));
    f.clock.now += 59_000;
    await f.source.table(ask({ region: "cn", unit: "sector" }));
    expect(f.count("cnSectors")).toBe(1);
    f.clock.now += 1_000;
    await f.source.table(ask({ region: "cn", unit: "sector" }));
    expect(f.count("cnSectors")).toBe(2);
  });

  it("a refusal is kept a minute, in a session and out of one: the same refusal answered unasked, then the source asked again", async () => {
    expect(REFUSAL_KEEP_MS).toBe(MIN);
    for (const start of [FRI_CN, SAT]) {
      const down = fake({ cnSectors: async () => emUnavailable() }, start);
      const first = refused(await down.source.table(ask({ region: "cn", unit: "sector" })));
      expect(first).toMatchObject({ code: "E_VENUE_UNREACHABLE", venue: "Eastmoney", message: "Eastmoney is not answering: A-share flows cannot be read now" });
      down.clock.now += 59_000;
      expect(refused(await down.source.table(ask({ region: "cn", unit: "sector", window: "5d" })))).toEqual(first);
      expect(down.count("cnSectors")).toBe(1);
      down.clock.now += 1_000;
      await down.source.table(ask({ region: "cn", unit: "sector" }));
      expect(down.count("cnSectors")).toBe(2);
    }
    // each table's own: Naver's and DefiLlama's too, by their keys
    const naver = no("E_VENUE_UNREACHABLE", { venue: "Naver", message: "Naver is not answering: Korea's flows cannot be read now" });
    const llama = no("E_VENUE_UNREACHABLE", { venue: "DefiLlama", message: "DefiLlama is not answering: stablecoin supply cannot be read now" });
    const kr = fake({ kr: async () => naver, crypto: async () => llama });
    expect(refused(await kr.source.table(ask({ region: "kr", unit: "market" })))).toEqual(naver);
    expect(refused(await kr.source.table(ask({ region: "kr", unit: "market" })))).toEqual(naver);
    await kr.source.table(ask({ region: "crypto", unit: "chain" }));
    expect([kr.count("kr"), kr.count("crypto")]).toEqual([1, 1]);
  });

  it("a table read, then refused once its keep is past: the refusal is the answer, never the older table", async () => {
    let up = true;
    const f = fake({ cnSectors: async () => (up ? CN_SECTORS : emUnavailable()) });
    table(await f.source.table(ask({ region: "cn", unit: "sector" })));
    up = false;
    f.clock.now += 60_000;
    expect(refused(await f.source.table(ask({ region: "cn", unit: "sector" }))).message).toBe("Eastmoney is not answering: A-share flows cannot be read now");
    up = true;
    f.clock.now += 59_000;
    expect(refused(await f.source.table(ask({ region: "cn", unit: "sector" }))).message).toBe("Eastmoney is not answering: A-share flows cannot be read now");
    f.clock.now += 1_000;
    expect(table(await f.source.table(ask({ region: "cn", unit: "sector" }))).rows).toHaveLength(4);
    expect(f.count("cnSectors")).toBe(3);
  });

  it("Eastmoney's table outside the session: kept until the next open, at most 6 h", async () => {
    const f = fake({}, SAT);
    await f.source.table(ask({ region: "hk", unit: "market" }));
    f.clock.now += 6 * HOUR - 1_000;
    await f.source.table(ask({ region: "hk", unit: "market" }));
    expect(f.count("southbound")).toBe(1);
    f.clock.now += 1_000;
    await f.source.table(ask({ region: "hk", unit: "market" }));
    expect(f.count("southbound")).toBe(2);
  });

  it("a sector table is one kept part whatever window, sort or limit is asked; a stock table is kept by its window and sort, whatever its limit", async () => {
    const f = fake();
    for (const a of [{}, { window: "5d" as const }, { sort: "out" as const }, { limit: 7 }]) await f.source.table(ask({ region: "cn", unit: "sector", ...a }));
    expect(f.count("cnSectors")).toBe(1);
    for (const a of [{}, {}, { window: "5d" as const }, { sort: "out" as const }, { limit: 7 }, { limit: 100 }]) await f.source.table(ask({ region: "cn", unit: "stock", ...a }));
    expect(f.asked.filter((x) => x.startsWith("cnStocks"))).toEqual(["cnStocks 1d in", "cnStocks 5d in", "cnStocks 1d out"]);
  });

  it("Naver: 60 s in Korea's session, 30 minutes outside", async () => {
    const live = fake({}, Date.parse("2026-12-04T01:00:00Z"));
    await live.source.table(ask({ region: "kr", unit: "market" }));
    live.clock.now += 59_000;
    await live.source.table(ask({ region: "kr", unit: "market" }));
    expect(live.count("kr")).toBe(1);
    live.clock.now += 1_000;
    await live.source.table(ask({ region: "kr", unit: "market" }));
    expect(live.count("kr")).toBe(2);
    const shut = fake({}, SAT);
    await shut.source.table(ask({ region: "kr", unit: "market" }));
    shut.clock.now += 30 * MIN - 1_000;
    await shut.source.table(ask({ region: "kr", unit: "market" }));
    expect(shut.count("kr")).toBe(1);
    shut.clock.now += 1_000;
    await shut.source.table(ask({ region: "kr", unit: "market" }));
    expect(shut.count("kr")).toBe(2);
  });

  it("DefiLlama: 30 minutes", async () => {
    const f = fake();
    await f.source.table(ask({ region: "crypto", unit: "chain" }));
    f.clock.now += 30 * MIN - 1_000;
    await f.source.table(ask({ region: "crypto", unit: "chain", window: "30d" }));
    expect(f.count("crypto")).toBe(1);
    f.clock.now += 1_000;
    await f.source.table(ask({ region: "crypto", unit: "chain" }));
    expect(f.count("crypto")).toBe(2);
  });

  it("Taiwan's tables are not kept here (its module keeps its two reads by the day table's date): every ask reaches it; a refusal is kept a minute", async () => {
    const f = fake();
    await f.source.table(ask({ region: "tw", unit: "sector" }));
    await f.source.table(ask({ region: "tw", unit: "sector" }));
    expect(f.count("twSectors")).toBe(2);
    const down = no("E_VENUE_UNREACHABLE", { venue: "TWSE", message: "TWSE is not answering: Taiwan's flows cannot be read now" });
    const d = fake({ twSectors: async () => down, twStocks: async () => down });
    expect(refused(await d.source.table(ask({ region: "tw", unit: "sector" })))).toEqual(down);
    d.clock.now += 59_000;
    expect(refused(await d.source.table(ask({ region: "tw", unit: "sector" })))).toEqual(down);
    expect(refused(await d.source.table(ask({ region: "tw", unit: "stock" })))).toEqual(down);
    expect(refused(await d.source.table(ask({ region: "tw", unit: "stock", limit: 5 })))).toEqual(down);
    expect([d.count("twSectors"), d.count("twStocks")]).toEqual([1, 1]);
    d.clock.now += 1_000;
    await d.source.table(ask({ region: "tw", unit: "sector" }));
    expect(d.count("twSectors")).toBe(2);
  });

  it("Taiwan's stock table, through the source: the module's rows, of null, its sort and limit handed on", async () => {
    const f = fake();
    const t = table(await f.source.table(ask({ region: "tw", unit: "stock", sort: "out", limit: 5 })));
    expect(t).toMatchObject({ region: "tw", unit: "stock", currency: "TWD", sort: "out", read: { rows: 1, of: null } });
    expect(f.asked).toEqual(["twStocks out 5"]);
  });
});

describe("flowsSource: the wait", () => {
  it("a part later than the wait: refused as not in time, and the late part lands in the keep for the next ask", async () => {
    const late = deferred<FlowPart | Refusal>();
    const f = fake({ cnSectors: () => late.promise }, FRI_CN, 20);
    const r = refused(await f.source.table(ask({ region: "cn", unit: "sector" })));
    expect(r).toMatchObject({ code: "E_VENUE_UNREACHABLE", venue: "Eastmoney", message: "Eastmoney did not answer in time: ask again in a moment" });
    late.resolve(CN_SECTORS);
    await tick(0);
    const t = table(await f.source.table(ask({ region: "cn", unit: "sector" })));
    expect(t.rows).toHaveLength(4);
    expect(f.count("cnSectors")).toBe(1);
  });

  it("a part later than the wait that then refuses: its refusal lands in the keep, and an ask inside the minute is that refusal, unasked", async () => {
    const late = deferred<FlowPart | Refusal>();
    const f = fake({ cnSectors: () => late.promise }, FRI_CN, 20);
    expect(refused(await f.source.table(ask({ region: "cn", unit: "sector" }))).message).toBe("Eastmoney did not answer in time: ask again in a moment");
    late.resolve(emUnavailable());
    await tick(0);
    f.clock.now += 59_000;
    expect(refused(await f.source.table(ask({ region: "cn", unit: "sector" }))).message).toBe("Eastmoney is not answering: A-share flows cannot be read now");
    expect(f.count("cnSectors")).toBe(1);
    f.clock.now += 1_000;
    await f.source.table(ask({ region: "cn", unit: "sector" }));
    expect(f.count("cnSectors")).toBe(2);
  });

  it("the US table with the estimate late: what was read by then is the answer, and the estimate lands in the keep", async () => {
    const late = deferred<Estimates | Refusal>();
    const f = fake({ usEstimates: () => late.promise }, FRI_CN, 20);
    const first = table(await f.source.table(ask({ region: "us", unit: "sector" })));
    expect(first.measures.map((m) => m.id)).toEqual(["creations"]);
    expect(first.notes).toEqual(["Eastmoney's estimate was not read"]);
    late.resolve(ESTIMATES);
    await tick(0);
    const second = table(await f.source.table(ask({ region: "us", unit: "sector" })));
    expect(second.measures.map((m) => m.id)).toEqual(["creations", "estimate"]);
    expect(f.count("usEstimates")).toBe(1);
  });

  it("State Street's files still being read with none kept: refused in words; the asks share the one read, which lands in the keep", async () => {
    const files = deferred<Funds>();
    const f = fake({ funds: () => files.promise }, FRI_CN, 20);
    const [a, b] = await Promise.all([f.source.table(ask({ region: "us", unit: "sector" })), f.source.table(ask({ region: "us", unit: "sector", window: "5d" }))]);
    for (const r of [a, b]) {
      expect(refused(r)).toMatchObject({ code: "E_VENUE_UNREACHABLE", venue: "State Street", message: "State Street's files are still being read: ask again in a moment" });
    }
    expect(refused(await f.source.table(ask({ region: "us", unit: "sector" }))).message).toBe("State Street's files are still being read: ask again in a moment");
    expect(f.count("funds")).toBe(1);
    files.resolve(fundsOf());
    await tick(0);
    expect(table(await f.source.table(ask({ region: "us", unit: "sector" }))).rows).toHaveLength(11);
    expect(f.count("funds")).toBe(1);
  });
});
