import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isRefusal, type Refusal } from "../../src/core/errors.ts";
import { emFlowListUrl, emFlowSecidsUrl, parseEmFlows, type EmFlowRow } from "../../src/live/eastmoney.ts";
import { CN_LEVEL_ONE, eastmoneyFlows } from "../../src/live/flows-eastmoney.ts";
import type { FlowPart } from "../../src/live/flows.ts";
import { no } from "../../src/refuse.ts";

type Diff = Record<string, unknown>;
const fx = (n: string): string => readFileSync(new URL(`../fixtures/flows/${n}`, import.meta.url), "utf8");
const diffOf = (n: string): Diff[] => (JSON.parse(fx(n)) as { data: { diff: Diff[] } }).data.diff;
/** rows in the clist's shape, through the client's own parser */
const clist = (diff: Diff[]): EmFlowRow[] => parseEmFlows(JSON.stringify({ rc: 0, data: { total: diff.length, diff } }))!;
const southboundRows = (): Diff[] => (JSON.parse(fx("em-southbound.json")) as { result: { data: Diff[] } }).result.data;
const refused: Refusal = no("E_VENUE_UNREACHABLE", { venue: "Eastmoney", message: "Eastmoney is not answering" });

/** a fake client: what it answers, and the URLs it was asked */
function fake(o: { flows?: EmFlowRow[] | Refusal; centre?: Diff[] | Refusal }) {
  const asked: string[] = [];
  const eastmoney = {
    flows: async (url: string) => { asked.push(url); return o.flows ?? []; },
    centre: async (url: string) => { asked.push(url); return o.centre ?? []; },
  };
  return { asked, em: eastmoneyFlows({ eastmoney }) };
}
const part = (v: FlowPart | Refusal): FlowPart => {
  if (isRefusal(v)) throw new Error(`refused: ${v.message}`);
  return v;
};
/** an epoch-seconds f124 */
const stamp = (iso: string): number => Date.parse(iso) / 1000;

const CN_FS = "m:0+t:6,m:0+t:80,m:1+t:2,m:1+t:23,m:0+t:81+s:2048";
const US_FUNDS = ["XLK", "XLF", "XLE", "XLV", "XLY", "XLP", "XLI", "XLB", "XLU", "XLRE", "XLC"];

afterEach(() => { vi.useRealTimers(); });

describe("CN_LEVEL_ONE", () => {
  // the fixtures' README, as the reads settled it
  const SETTLED = "农林牧渔 BK0433 · 基础化工 BK1206 · 钢铁 BK0479 · 有色金属 BK0478 · 电子 BK1201 · 家用电器 BK0456 · 食品饮料 BK0438 · 纺织服饰 BK0436 · "
    + "轻工制造 BK1212 · 医药生物 BK1216 · 公用事业 BK0427 · 交通运输 BK1210 · 房地产 BK1202 · 商贸零售 BK1213 · 社会服务 BK1214 · 综合 BK1217 · "
    + "建筑材料 BK1208 · 建筑装饰 BK1209 · 电力设备 BK1200 · 国防军工 BK1204 · 计算机 BK1207 · 传媒 BK0486 · 通信 BK1215 · 银行 BK1283 · "
    + "非银金融 BK1203 · 汽车 BK1211 · 机械设备 BK1205 · 煤炭 BK0437 · 石油石化 BK0464 · 环保 BK0728 · 美容护理 BK1035";

  it("the 31 level-one industries, each with the board code the reads settled", () => {
    expect(CN_LEVEL_ONE.map((b) => `${b.name} ${b.code}`).join(" · ")).toBe(SETTLED);
    expect(new Set(CN_LEVEL_ONE.map((b) => b.code)).size).toBe(31);
  });
  it("each board is in the fixture under its code, with its name", () => {
    const byCode = new Map(diffOf("em-cn-sectors.json").map((d) => [d.f12, d.f14]));
    for (const b of CN_LEVEL_ONE) expect(byCode.get(b.code)).toBe(b.name);
  });
});

describe("cnSectors()", () => {
  it("asks one ulist naming the 31 boards; 31 rows of 31, nothing missing", async () => {
    const { asked, em } = fake({ flows: clist(diffOf("em-cn-sectors.json")) });
    const p = part(await em.cnSectors());
    expect(asked).toEqual([emFlowSecidsUrl(CN_LEVEL_ONE.map((b) => `90.${b.code}`))]);
    expect(p.rows).toHaveLength(31);
    expect(p.of).toBe(31);
    expect(p.missing).toEqual([]);
    expect(p.rows.map((r) => r.name)).toEqual(CN_LEVEL_ONE.map((b) => b.name));
  });
  it("电子: its board code, its name, the day's change and turnover, the estimate by window with its share, its lead", async () => {
    const raw = diffOf("em-cn-sectors.json").find((d) => d.f12 === "BK1201")!;
    const p = part(await fake({ flows: clist(diffOf("em-cn-sectors.json")) }).em.cnSectors());
    expect(p.rows.find((r) => r.id === "BK1201")).toEqual({
      id: "BK1201", name: "电子", changePct: raw.f3, turnover: raw.f6,
      flows: { estimate: { "1d": raw.f62, "5d": raw.f164, "10d": raw.f174, ofTurnover: raw.f184 } },
      lead: { id: "688825", name: "长鑫科技" },
    });
  });
  it("29 of the 31: the two the answer lacks are missing, by name, and of is still 31", async () => {
    const short = diffOf("em-cn-sectors.json").filter((d) => d.f12 !== "BK0479" && d.f12 !== "BK0728");
    const p = part(await fake({ flows: clist(short) }).em.cnSectors());
    expect(p.rows).toHaveLength(29);
    expect(p.missing).toEqual(["钢铁", "环保"]);
    expect(p.of).toBe(31);
  });
  it("every row's lead is its board's f204 and f205", async () => {
    const diff = diffOf("em-cn-sectors.json");
    const p = part(await fake({ flows: clist(diff) }).em.cnSectors());
    for (const row of p.rows) {
      const raw = diff.find((d) => d.f12 === row.id)!;
      expect(row.lead).toEqual({ id: raw.f205, name: raw.f204 });
    }
  });
  it("a row is named from the table, not from the answer", async () => {
    const diff = diffOf("em-cn-sectors.json").map((d) => (d.f12 === "BK1201" ? { ...d, f14: "电子Ⅱ" } : d));
    const p = part(await fake({ flows: clist(diff) }).em.cnSectors());
    expect(p.rows.find((r) => r.id === "BK1201")!.name).toBe("电子");
  });
  it("a figure written as a dash is null, never 0, and the row stays", async () => {
    const diff = diffOf("em-cn-sectors.json").map((d) => (d.f12 === "BK0479" ? { ...d, f62: "-", f184: "-" } : d));
    const p = part(await fake({ flows: clist(diff) }).em.cnSectors());
    const steel = p.rows.find((r) => r.id === "BK0479")!;
    expect(steel.flows.estimate).toEqual({ "1d": null, "5d": 161511040, "10d": -3570992, ofTurnover: null });
    expect(p.rows).toHaveLength(31);
  });
  it("asOf is the latest quote's date in Shanghai: Friday's on a Sunday read", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-06T10:00:00+08:00") });
    const p = part(await fake({ flows: clist(diffOf("em-cn-sectors.json")) }).em.cnSectors());
    expect(p.asOf).toBe("2026-12-04");
  });
  it("asOf is told in Shanghai's zone, not UTC's or the machine's", async () => {
    // 2026-12-04 16:30 UTC is 2026-12-05 00:30 in Shanghai
    const diff = diffOf("em-cn-sectors.json").map((d) => (d.f12 === "BK1035" ? { ...d, f124: stamp("2026-12-04T16:30:00Z") } : d));
    const p = part(await fake({ flows: clist(diff) }).em.cnSectors());
    expect(p.asOf).toBe("2026-12-05");
  });
  it("an answer with none of the 31 is refused in the market's words", async () => {
    const other = clist([{ f12: "BK9999", f14: "其他", f62: 1, f124: 1796369997 }]);
    const r = await fake({ flows: other }).em.cnSectors();
    expect(isRefusal(r)).toBe(true);
    expect(JSON.stringify(r)).toContain("Eastmoney is not answering");
  });
  it("a client refusal passes through unchanged", async () => {
    expect(await fake({ flows: refused }).em.cnSectors()).toBe(refused);
  });
});

describe("cnStocks()", () => {
  const SHARES: Diff[] = [
    { f2: 1450.5, f3: -1.2, f6: 5200000000, f12: "600519", f14: "贵州茅台", f62: -312000000, f164: -800000000, f174: "-", f184: -6, f124: 1796369997 },
    { f2: 245.1, f3: 3.4, f6: 1100000000, f12: "300750", f14: "宁德时代", f62: 45000000, f164: 90000000, f174: 120000000, f184: 4.1, f124: 1796369997 },
    { f2: "-", f3: "-", f6: "-", f12: "000001", f14: "平安银行", f62: "-", f164: "-", f174: "-", f184: "-", f124: 1796369000 },
  ];

  it("5d, out: asks the A-share list by f164, ascending, a hundred rows whatever the table's limit (the source cuts it)", async () => {
    const { asked, em } = fake({ flows: clist(SHARES) });
    part(await em.cnStocks({ window: "5d", sort: "out" }));
    expect(asked).toEqual([emFlowListUrl(CN_FS, { fid: "f164", asc: true, pz: 100 })]);
    expect(asked[0]).toContain(`&fs=${CN_FS}&`);
    expect(asked[0]).toMatch(/[?&]pz=100&po=0&.*[?&]fid=f164&/);
  });
  it("1d asks by f62 and 10d by f174, the largest first for in, a hundred rows each", async () => {
    const { asked, em } = fake({ flows: clist(SHARES) });
    await em.cnStocks({ window: "1d", sort: "in" });
    await em.cnStocks({ window: "10d", sort: "in" });
    expect(asked).toEqual([emFlowListUrl(CN_FS, { fid: "f62", asc: false, pz: 100 }), emFlowListUrl(CN_FS, { fid: "f174", asc: false, pz: 100 })]);
    expect(asked[0]).toMatch(/[?&]pz=100&po=1&.*[?&]fid=f62&/);
  });
  it("the asked window's figure blank on every row: a note says Eastmoney gave none for these shares; one row with it, no note", async () => {
    const blank = SHARES.map((d) => ({ ...d, f174: "-" }));
    expect(part(await fake({ flows: clist(blank) }).em.cnStocks({ window: "10d", sort: "out" })).notes).toEqual(["Eastmoney gave no 10d figure for any of these shares"]);
    expect(part(await fake({ flows: clist(SHARES) }).em.cnStocks({ window: "10d", sort: "out" })).notes ?? []).toEqual([]);
    // the note is the asked window's: the same rows asked at 1d have their figure
    expect(part(await fake({ flows: clist(blank) }).em.cnStocks({ window: "1d", sort: "in" })).notes ?? []).toEqual([]);
    const hk = diffOf("em-hk-flow.json").map((d) => ({ ...d, f62: "-" }));
    expect(part(await fake({ flows: clist(hk) }).em.hkStocks({ window: "1d", sort: "in" })).notes).toEqual(["Eastmoney gave no 1d figure for any of these shares"]);
  });
  it("each row opens the China page by its six digits and carries the estimate by window; a dash is null", async () => {
    const p = part(await fake({ flows: clist(SHARES) }).em.cnStocks({ window: "1d", sort: "in" }));
    expect(p.rows[0]).toEqual({
      id: "600519", name: "贵州茅台", changePct: -1.2, turnover: 5200000000,
      flows: { estimate: { "1d": -312000000, "5d": -800000000, "10d": null, ofTurnover: -6 } },
      opens: { venue: "china", symbol: "600519" },
    });
    for (const row of p.rows) expect(row.opens).toEqual({ venue: "china", symbol: row.id });
    expect(p.rows.map((r) => r.opens?.symbol)).toEqual(["600519", "300750", "000001"]);
    expect(p.rows[2]).toMatchObject({ changePct: null, turnover: null, flows: { estimate: { "1d": null, "5d": null, "10d": null, ofTurnover: null } } });
  });
  it("a share list has no count to be read of and nothing missing; asOf is Shanghai's date", async () => {
    const p = part(await fake({ flows: clist(SHARES) }).em.cnStocks({ window: "1d", sort: "in" }));
    expect(p.of).toBeNull();
    expect(p.missing).toEqual([]);
    expect(p.asOf).toBe("2026-12-04");
  });
  it("an empty list is refused in the market's words", async () => {
    const r = await fake({ flows: [] }).em.cnStocks({ window: "1d", sort: "in" });
    expect(isRefusal(r)).toBe(true);
    expect(JSON.stringify(r)).toContain("Eastmoney is not answering");
  });
  it("a client refusal passes through unchanged", async () => {
    expect(await fake({ flows: refused }).em.cnStocks({ window: "1d", sort: "in" })).toBe(refused);
  });
});

describe("hkStocks()", () => {
  it("the main board by today's estimate: the fixture's 20 rows, each opening the Hong Kong page, the 1d window alone", async () => {
    const { asked, em } = fake({ flows: parseEmFlows(fx("em-hk-flow.json"))! });
    const p = part(await em.hkStocks({ window: "1d", sort: "in" }));
    expect(asked).toEqual([emFlowListUrl("m:128+t:3", { fid: "f62", asc: false, pz: 100 })]);
    expect(p.rows).toHaveLength(20);
    expect(p.rows[0]).toEqual({
      id: "02318", name: "中国平安", changePct: -1.63, turnover: 1573287312,
      flows: { estimate: { "1d": 262739500, ofTurnover: 16.7 } },
      opens: { venue: "hk", symbol: "02318" },
    });
    for (const row of p.rows) {
      expect(row.opens).toEqual({ venue: "hk", symbol: row.id });
      expect(Object.keys(row.flows.estimate!).sort()).toEqual(["1d", "ofTurnover"]);
    }
    expect(p.asOf).toBe("2026-12-04");
    expect(p.of).toBeNull();
    expect(p.missing).toEqual([]);
  });
  it("out asks the smallest first, a hundred rows", async () => {
    const { asked, em } = fake({ flows: parseEmFlows(fx("em-hk-flow.json"))! });
    await em.hkStocks({ window: "1d", sort: "out" });
    expect(asked).toEqual([emFlowListUrl("m:128+t:3", { fid: "f62", asc: true, pz: 100 })]);
  });
  it("asOf is told in Hong Kong's zone", async () => {
    // 2026-12-04 17:00 UTC is 2026-12-05 01:00 in Hong Kong
    const diff = diffOf("em-hk-flow.json").map((d, i) => (i === 3 ? { ...d, f124: stamp("2026-12-04T17:00:00Z") } : d));
    const p = part(await fake({ flows: clist(diff) }).em.hkStocks({ window: "1d", sort: "in" }));
    expect(p.asOf).toBe("2026-12-05");
  });
  it("a window the table does not carry is refused, and nothing is asked", async () => {
    const { asked, em } = fake({ flows: parseEmFlows(fx("em-hk-flow.json"))! });
    const r = await em.hkStocks({ window: "5d", sort: "in" });
    expect(isRefusal(r) && r.code).toBe("E_MARKET_BAD_REQUEST");
    expect(asked).toEqual([]);
  });
  it("a client refusal passes through unchanged", async () => {
    expect(await fake({ flows: refused }).em.hkStocks({ window: "1d", sort: "in" })).toBe(refused);
  });
});

describe("usEstimates()", () => {
  it("asks the funds as 107.<ticker> and maps each to its estimate, its share, its change and its turnover", async () => {
    const { asked, em } = fake({ flows: parseEmFlows(fx("em-us-sector-etfs.json"))! });
    const got = await em.usEstimates(US_FUNDS);
    if (isRefusal(got)) throw new Error("refused");
    expect(asked).toEqual([emFlowSecidsUrl(US_FUNDS.map((t) => `107.${t}`))]);
    expect(got.estimates.get("XLK")).toEqual({ main: -2717932, share: -0.12, changePct: -3.76, turnover: 2254689520 });
    expect([...got.estimates.keys()]).toEqual(US_FUNDS);
  });
  it("asOf is the latest quote's date in New York: Friday's for the fixture, on a Sunday read", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-06T10:00:00-05:00") });
    const got = await fake({ flows: parseEmFlows(fx("em-us-sector-etfs.json"))! }).em.usEstimates(US_FUNDS);
    if (isRefusal(got)) throw new Error("refused");
    expect(got.asOf).toBe("2026-12-04");
  });
  it("asOf is told in New York's zone, from the asked funds' rows alone", async () => {
    // 2026-12-05 01:00 UTC is 2026-12-04 20:00 in New York; SPY, not asked, carries a later day that is not read
    const diff = diffOf("em-us-sector-etfs.json").map((d) => (d.f12 === "XLK" ? { ...d, f124: stamp("2026-12-05T01:00:00Z") }
      : d.f12 === "SPY" ? { ...d, f124: stamp("2026-12-07T21:00:00Z") } : d));
    const got = await fake({ flows: clist(diff) }).em.usEstimates(US_FUNDS);
    if (isRefusal(got)) throw new Error("refused");
    expect(got.asOf).toBe("2026-12-04");
  });
  it("a fund the answer lacks is not in the map, nor one that was not asked", async () => {
    const diff = diffOf("em-us-sector-etfs.json").filter((d) => d.f12 !== "XLRE");
    const got = await fake({ flows: clist(diff) }).em.usEstimates(US_FUNDS);
    if (isRefusal(got)) throw new Error("refused");
    expect(got.estimates.has("XLRE")).toBe(false);
    expect(got.estimates.has("SPY")).toBe(false);
    expect(got.estimates.size).toBe(10);
  });
  it("an empty answer is refused in the market's words", async () => {
    const r = await fake({ flows: clist([]) }).em.usEstimates(US_FUNDS);
    expect(isRefusal(r)).toBe(true);
    expect(JSON.stringify(r)).toContain("Eastmoney is not answering");
  });
  it("an answer holding only a fund that was not asked (SPY) is refused in the market's words", async () => {
    const r = await fake({ flows: clist(diffOf("em-us-sector-etfs.json").filter((d) => d.f12 === "SPY")) }).em.usEstimates(US_FUNDS);
    expect(isRefusal(r)).toBe(true);
    expect(JSON.stringify(r)).toContain("Eastmoney is not answering");
  });
  it("asked funds whose rows carry no time are refused: no date is made up", async () => {
    const diff = diffOf("em-us-sector-etfs.json").map(({ f124: _, ...d }) => d);
    const r = await fake({ flows: clist(diff) }).em.usEstimates(US_FUNDS);
    expect(isRefusal(r)).toBe(true);
    expect(JSON.stringify(r)).toContain("Eastmoney is not answering");
  });
  it("a client refusal passes through unchanged", async () => {
    expect(await fake({ flows: refused }).em.usEstimates(US_FUNDS)).toBe(refused);
  });
});

describe("southbound()", () => {
  it("the two southbound legs from the data centre, in Hong Kong dollars; the northbound rows are not drawn", async () => {
    const { asked, em } = fake({ centre: southboundRows() });
    const p = part(await em.southbound());
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatch(/^https:\/\/datacenter-web\.eastmoney\.com\/api\/data\/v1\/get\?reportName=RPT_MUTUAL_QUOTA&/);
    expect(p.rows).toEqual([
      { id: "southbound-sh", name: "Southbound · Shanghai", flows: { southbound: { "1d": 3710908200 } } },
      { id: "southbound-sz", name: "Southbound · Shenzhen", flows: { southbound: { "1d": 70070100 } } },
    ]);
    expect(p.asOf).toBe("2026-12-04");
    expect(p.of).toBe(2);
    expect(p.missing).toEqual([]);
  });
  it("a leg the answer lacks is missing, by name", async () => {
    const p = part(await fake({ centre: southboundRows().filter((d) => d.MUTUAL_TYPE !== "004") }).em.southbound());
    expect(p.rows.map((r) => r.id)).toEqual(["southbound-sh"]);
    expect(p.missing).toEqual(["Southbound · Shenzhen"]);
    expect(p.of).toBe(2);
  });
  it("a leg's blank figure is null, never 0", async () => {
    const rows = southboundRows().map((d) => (d.MUTUAL_TYPE === "002" ? { ...d, netBuyAmt: null } : d));
    const p = part(await fake({ centre: rows }).em.southbound());
    expect(p.rows[0]!.flows.southbound).toEqual({ "1d": null });
  });
  it("an answer with neither southbound leg is refused in the market's words", async () => {
    const r = await fake({ centre: southboundRows().filter((d) => d.FUNDS_DIRECTION !== "南向") }).em.southbound();
    expect(isRefusal(r)).toBe(true);
    expect(JSON.stringify(r)).toContain("Eastmoney is not answering");
  });
  it("a client refusal passes through unchanged", async () => {
    expect(await fake({ centre: refused }).em.southbound()).toBe(refused);
  });
});
