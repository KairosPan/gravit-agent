import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { eastmoney, emFlowListUrl, emFlowSecidsUrl, emKlineUrl, emListUrl, emSecidsUrl, parseEmFlows, parseEmKline, parseEmList } from "../../src/live/eastmoney.ts";
import { isRefusal } from "../../src/core/errors.ts";
import type { CnHttp, CnReply } from "../../src/live/cn-http.ts";

const fx = (n: string): string => readFileSync(new URL(`../fixtures/regions/${n}`, import.meta.url), "utf8");
const flowFx = (n: string): string => readFileSync(new URL(`../fixtures/flows/${n}`, import.meta.url), "utf8");
const body = (s: string, status = 200): CnReply => ({ status, bytes: new TextEncoder().encode(s) });

afterEach(() => { vi.useRealTimers(); });

describe("parsers", () => {
  it("the HK list's first row", () => {
    const rows = parseEmList(fx("em-hk-list.json"))!;
    expect(rows[0]).toMatchObject({ code: "02800", name: "盈富基金", price: 22.54, changePct: -1.74, turnover: 28914506240, prevClose: 22.94, open: 22.64, high: 22.72, low: 22.42 });
    expect(rows.length).toBeGreaterThan(10);
  });
  it("the index list: 12 rows or more, N225's level and quote time", () => {
    const rows = parseEmList(fx("em-indices.json"))!;
    expect(rows.length).toBeGreaterThanOrEqual(12);
    const n = rows.find((r) => r.code === "N225")!;
    expect(n.price).toBe(56436.65);
    expect(n.volume).toBeNull();
    expect(n.at).toBe(new Date(1795156200 * 1000).toISOString());
  });
  it("a dash is a missing number", () => {
    const rows = parseEmList(JSON.stringify({ data: { diff: [{ f2: "-", f3: "-", f12: "X", f14: "x" }] } }))!;
    expect(rows[0]).toMatchObject({ code: "X", price: null, changePct: null });
  });
  it("anything else is null", () => {
    expect(parseEmList("<html>busy</html>")).toBeNull();
    expect(parseEmList("{}")).toBeNull();
    expect(parseEmKline("<html>busy</html>")).toBeNull();
  });
  it("the kline's bars, oldest first", () => {
    const bars = parseEmKline(fx("em-kline.json"))!;
    const klines = (JSON.parse(fx("em-kline.json")) as { data: { klines: string[] } }).data.klines;
    expect(bars).toHaveLength(klines.length);
    expect(bars[0]).toEqual({ t: Date.parse("2025-07-29T15:00:00+08:00"), o: 40767.77, c: 40674.55, h: 40792.85, l: 40563.53 });
  });
});

describe("flow rows", () => {
  type Diff = Record<string, unknown>;
  const sectors = (): Diff[] => (JSON.parse(flowFx("em-cn-sectors.json")) as { data: { diff: Diff[] } }).data.diff;

  it("the 31 boards; 电子's figures are the fixture's f62, f184, f164 and f174, its lead f204 and f205", () => {
    const rows = parseEmFlows(flowFx("em-cn-sectors.json"))!;
    expect(rows).toHaveLength(sectors().length);
    expect(rows).toHaveLength(31);
    const raw = sectors().find((d) => d.f14 === "电子")!;
    expect(rows.find((r) => r.name === "电子")).toEqual({
      code: "BK1201", name: "电子", price: raw.f2, changePct: raw.f3, turnover: raw.f6,
      main: raw.f62, mainShare: raw.f184, main5: raw.f164, main10: raw.f174,
      leadName: raw.f204, leadCode: raw.f205, at: new Date((raw.f124 as number) * 1000).toISOString(),
    });
  });
  it("a share's row: no lead, and the windows the reply left out are null", () => {
    const rows = parseEmFlows(flowFx("em-hk-flow.json"))!;
    expect(rows).toHaveLength(20);
    expect(rows[0]).toEqual({
      code: "02318", name: "中国平安", price: 51.45, changePct: -1.63, turnover: 1573287312, main: 262739500, mainShare: 16.7, main5: null, main10: null,
      at: new Date(1796371692 * 1000).toISOString(),
    });
  });
  it("a figure written as a dash is null, never 0; a dash for a lead is no lead", () => {
    const rows = parseEmFlows(JSON.stringify({ data: { diff: [{ f2: "-", f3: "-", f6: "-", f12: "BK0479", f14: "钢铁", f62: "-", f184: "-", f164: 5, f174: "-", f204: "-", f205: "-" }] } }))!;
    expect(rows[0]).toEqual({ code: "BK0479", name: "钢铁", price: null, changePct: null, turnover: null, main: null, mainShare: null, main5: 5, main10: null });
  });
  it("anything else is null", () => {
    expect(parseEmFlows("<html>busy</html>")).toBeNull();
    expect(parseEmFlows("{}")).toBeNull();
    expect(parseEmFlows(JSON.stringify({ rc: 0, data: null }))).toBeNull();
  });
});

describe("urls", () => {
  it("carry the filter, the sort and the right ut", () => {
    expect(emListUrl("m:128+t:3", { fid: "f6", pz: 50 })).toBe("https://push2delay.eastmoney.com/api/qt/clist/get?pn=1&pz=50&po=1&np=1&fltt=2&invt=2&fid=f6&fs=m:128+t:3&fields=f2,f3,f4,f5,f6,f12,f14,f15,f16,f17,f18&ut=bd1d9ddb04089700cf9c27f6f7426281");
    expect(emSecidsUrl(["100.N225", "100.HSI"])).toContain("secids=100.N225,100.HSI&fields=f2,f3,f4,f12,f14,f18,f124");
    expect(emKlineUrl("100.N225", 320)).toContain("push2his.eastmoney.com/api/qt/stock/kline/get?secid=100.N225&klt=101&fqt=1&lmt=320");
  });
  it("a flow ranking: the window's field, the largest first, or the smallest first when ascending", () => {
    expect(emFlowListUrl("m:128+t:3", { fid: "f62", asc: false, pz: 30 })).toBe("https://push2delay.eastmoney.com/api/qt/clist/get?pn=1&pz=30&po=1&np=1&fltt=2&invt=2&fid=f62&fs=m:128+t:3&fields=f2,f3,f6,f12,f14,f62,f184,f164,f174,f124&ut=bd1d9ddb04089700cf9c27f6f7426281");
    expect(emFlowListUrl("m:128+t:3", { fid: "f174", asc: true, pz: 10 })).toContain("pz=10&po=0&np=1&fltt=2&invt=2&fid=f174&");
  });
  it("named flow rows carry the lead's fields", () => {
    expect(emFlowSecidsUrl(["90.BK0433", "90.BK1206"])).toBe("https://push2delay.eastmoney.com/api/qt/ulist.np/get?fltt=2&secids=90.BK0433,90.BK1206&fields=f2,f3,f6,f12,f14,f62,f184,f164,f174,f204,f205,f124&ut=bd1d9ddb04089700cf9c27f6f7426281");
  });
});

describe("eastmoney()", () => {
  it("reads a list with the Referer", async () => {
    let seen: Record<string, string> | undefined;
    const em = eastmoney({ http: async (_u, init) => { seen = init.headers; return body(fx("em-indices.json")); } });
    const rows = await em.list(emSecidsUrl(["100.N225"]));
    expect(isRefusal(rows)).toBe(false);
    expect(seen?.referer).toBe("https://quote.eastmoney.com/");
  });
  it("a 403, a 429, a 500 and an unparseable 200 are refusals in the market's words", async () => {
    for (const reply of [body("secret upstream", 403), body("x", 429), body("x", 500), body("<html>busy</html>")]) {
      const r = await eastmoney({ http: async () => reply }).list(emListUrl("m:1", { fid: "f6", pz: 5 }));
      expect(isRefusal(r)).toBe(true);
      expect(JSON.stringify(r)).not.toMatch(/secret|push2delay|busy/);
      expect(JSON.stringify(r)).toContain("Eastmoney");
    }
  });
  it("a 429 pauses the host: the next ask sends nothing and is refused", async () => {
    let n = 0;
    const em = eastmoney({ http: (async () => { n++; return body("x", 429); }) as CnHttp });
    await em.kline(emKlineUrl("100.N225", 5));
    const r = await em.kline(emKlineUrl("100.N225", 5));
    expect(isRefusal(r)).toBe(true);
    expect(n).toBe(1);
  });
  it("a hanging source is asked twice and refused within 9 s", async () => {
    vi.useFakeTimers();
    let n = 0;
    const em = eastmoney({ http: () => { n++; return new Promise<CnReply>(() => {}); } });
    const pending = em.list(emListUrl("m:1", { fid: "f6", pz: 5 }));
    await vi.advanceTimersByTimeAsync(8_999);
    const r = await pending;
    expect(n).toBe(2);
    expect(isRefusal(r)).toBe(true);
  });
  it("a host off the list is refused without a request", async () => {
    let n = 0;
    const r = await eastmoney({ http: async () => { n++; return body("{}"); } }).list("https://evil.example.com/x");
    expect(isRefusal(r)).toBe(true);
    expect(n).toBe(0);
  });
  it("reads flow rows with the quote Referer", async () => {
    let seen: Record<string, string> | undefined;
    const em = eastmoney({ http: async (_u, init) => { seen = init.headers; return body(flowFx("em-cn-sectors.json")); } });
    const rows = await em.flows(emFlowSecidsUrl(["90.BK1201"]));
    expect(isRefusal(rows)).toBe(false);
    expect(rows).toHaveLength(31);
    expect(seen?.referer).toBe("https://quote.eastmoney.com/");
  });
  it("flow rows that do not parse, or a status, are refusals in the market's words", async () => {
    for (const reply of [body("secret upstream", 502), body("<html>busy</html>")]) {
      const r = await eastmoney({ http: async () => reply }).flows(emFlowListUrl("m:128+t:3", { fid: "f62", asc: false, pz: 5 }));
      expect(isRefusal(r)).toBe(true);
      expect(JSON.stringify(r)).not.toMatch(/secret|push2delay|busy/);
      expect(JSON.stringify(r)).toContain("Eastmoney");
    }
  });
  it("the data centre: its own host and Referer, the report's rows", async () => {
    const seen: Array<{ url: string; referer: string | undefined }> = [];
    const em = eastmoney({ http: async (url, init) => { seen.push({ url, referer: init.headers?.referer }); return body(flowFx("em-southbound.json")); } });
    const rows = await em.centre("https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_MUTUAL_QUOTA");
    expect(isRefusal(rows)).toBe(false);
    expect(rows).toHaveLength(4);
    expect((rows as Array<Record<string, unknown>>)[1]).toMatchObject({ MUTUAL_TYPE: "002", FUNDS_DIRECTION: "南向", netBuyAmt: 371090.82 });
    expect(seen).toEqual([{ url: "https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_MUTUAL_QUOTA", referer: "https://data.eastmoney.com/" }]);
  });
  it("the data centre's empty answer, a page and a status are refusals in the market's words", async () => {
    const empty = JSON.stringify({ version: null, result: null, success: false, message: "secret: 返回数据为空", code: 9201 });
    for (const reply of [body(empty), body("<html>busy</html>"), body("x", 500)]) {
      const r = await eastmoney({ http: async () => reply }).centre("https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_MUTUAL_QUOTA");
      expect(isRefusal(r)).toBe(true);
      expect(JSON.stringify(r)).not.toMatch(/secret|datacenter|busy|返回/);
      expect(JSON.stringify(r)).toContain("Eastmoney");
    }
  });
});
