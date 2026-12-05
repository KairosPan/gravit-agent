import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isRefusal, type Refusal } from "../../src/core/errors.ts";
import type { CnHttp, CnReply } from "../../src/live/cn-http.ts";
import { TW_COMPANIES_URL, TW_INDUSTRIES, twFlows, twT86Url } from "../../src/live/flows-tw.ts";
import type { FlowPart, FlowRow } from "../../src/live/flows.ts";
import { parseDayAll, type DayTable } from "../../src/live/tw-parse.ts";

const fx = (n: string): string => readFileSync(new URL(`../fixtures/flows/${n}`, import.meta.url), "utf8");
const T86_BODY = fx("tw-t86.json");
const COMPANIES_BODY = fx("tw-companies.json");
const T86 = JSON.parse(T86_BODY) as { stat: string; date: string; fields: string[]; data: string[][] };
const COMPANIES = JSON.parse(COMPANIES_BODY) as Array<Record<string, string>>;
const DAY: DayTable = parseDayAll(fx("tw-day-all.json"))!;

const text = (s: string, status = 200): CnReply => ({ status, bytes: new TextEncoder().encode(s) });
const part = (v: FlowPart | Refusal): FlowPart => { if (isRefusal(v)) throw new Error(`refused: ${v.message}`); return v; };
const refused = (v: FlowPart | Refusal): Refusal => { if (!isRefusal(v)) throw new Error("answered"); return v; };

/** a fake TWSE: T86 and the company list as given (the fixtures unless said), the URLs asked and each ask's bounds */
function net(o: { t86?: (url: string, n: number) => CnReply; companies?: () => CnReply } = {}) {
  const sent: string[] = [];
  const inits: Array<Parameters<CnHttp>[1]> = [];
  const http: CnHttp = async (url, init) => {
    sent.push(url);
    inits.push(init);
    if (url.includes("/fund/T86")) return o.t86 ? o.t86(url, sent.filter((u) => u === url).length) : text(T86_BODY);
    if (url === TW_COMPANIES_URL) return o.companies ? o.companies() : text(COMPANIES_BODY);
    return { status: 404, bytes: new Uint8Array() };
  };
  return { http, sent, inits };
}
const flowsOver = (n: ReturnType<typeof net>, day: DayTable | null = DAY) => twFlows({ http: n.http, day: async () => day });

// ---- the fixtures' figures, worked out here apart from the module -------------------------------------------------------------------
const col = (name: string): number => T86.fields.indexOf(name);
const NET = col("三大法人買賣超股數");
const num = (s: string): number => Number(s.replace(/,/g, ""));
const closeOf = new Map(DAY.rows.map((r) => [r.code, r.close]));
const tradeValueOf = new Map(DAY.rows.map((r) => [r.code, r.tradeValue]));
const industryOf = new Map(COMPANIES.map((c) => [c["公司代號"]!, c["產業別"]!]));
const nameOf = new Map(COMPANIES.map((c) => [c["公司代號"]!, c["公司簡稱"]!]));
const codes = (keep: (code: string) => boolean): string[] => T86.data.map((r) => r[0]!).filter(keep);
/** the institutions' net in TWD over the T86 rows whose code passes `keep`: 三大法人買賣超股數 × the day table's close */
const netOf = (keep: (code: string) => boolean): number =>
  T86.data.filter((r) => keep(r[0]!)).reduce((s, r) => s + num(r[NET]!) * closeOf.get(r[0]!)!, 0);
const listed = (code: string): boolean => industryOf.has(code);
const sum = (xs: number[]): number => xs.reduce((s, x) => s + x, 0);
const figure = (r: FlowRow): number => r.flows.institutions!["1d"]!;
const rowOf = (p: FlowPart, id: string): FlowRow => p.rows.find((r) => r.id === id)!;
/** a T86 body of the fixture's shape holding only `rows`, for `date` (YYYYMMDD) */
const t86Of = (rows: string[][], date = T86.date): string => JSON.stringify({ ...T86, date, data: rows });
const fixtureRow = (code: string): string[] => [...T86.data.find((r) => r[0] === code)!];

describe("TW_INDUSTRIES", () => {
  it("TWSE's industry codes and their Chinese names, 91 the depositary receipts", () => {
    expect(Object.keys(TW_INDUSTRIES)).toHaveLength(37);
    expect(TW_INDUSTRIES["01"]).toBe("水泥工業");
    expect(TW_INDUSTRIES["24"]).toBe("半導體業");
    expect(TW_INDUSTRIES["28"]).toBe("電子零組件業");
    expect(TW_INDUSTRIES["38"]).toBe("居家生活");
    expect(TW_INDUSTRIES["91"]).toBe("存託憑證");
  });
  it("names every industry code of the company list", () => {
    for (const code of new Set(industryOf.values())) expect(TW_INDUSTRIES[code], code).toBeTypeOf("string");
  });
});

describe("twFlows().sectors()", () => {
  it("asks T86 for the day table's date, then the company list, each once, bounded at 8 s and 2 MB", async () => {
    const n = net();
    part(await flowsOver(n).sectors());
    expect(n.sent).toEqual([twT86Url("2026-12-04"), TW_COMPANIES_URL]);
    expect(n.sent[0]).toBe("https://www.twse.com.tw/rwd/zh/fund/T86?date=20261204&selectType=ALLBUT0999&response=json");
    expect(TW_COMPANIES_URL).toBe("https://openapi.twse.com.tw/v1/opendata/t187ap03_L");
    expect(n.inits.every((i) => i.timeoutMs === 8_000 && i.maxBytes === 2 * 1024 * 1024)).toBe(true);
  });

  it("半導體業's net is the sum over its codes of 三大法人買賣超股數 × the close; its parts sum to it within a dollar; its turnover is its shares'", async () => {
    const p = part(await flowsOver(net()).sectors());
    const semis = rowOf(p, "24");
    const inSemis = (code: string): boolean => industryOf.get(code) === "24";
    expect(semis.name).toBe("半導體業");
    expect(figure(semis)).toBeCloseTo(netOf(inSemis), 2);
    expect(Math.abs(semis.parts!.foreign + semis.parts!.trusts + semis.parts!.dealers - figure(semis))).toBeLessThan(1);
    expect(semis.turnover).toBe(sum(codes(inSemis).map((c) => tradeValueOf.get(c)!)));
    expect(semis).not.toHaveProperty("opens");
  });

  it("every industry with a listed company is a row, named from TWSE's codes: 33 of 33, as of T86's date", async () => {
    const p = part(await flowsOver(net()).sectors());
    expect(p.rows).toHaveLength(33);
    expect(p.of).toBe(33);
    expect(p.missing).toEqual([]);
    expect(p.asOf).toBe("2026-12-04");
    for (const r of p.rows) expect(r.name).toBe(TW_INDUSTRIES[r.id]);
  });

  it("the ETFs (codes with no company row) are in no sector, and the note counts them", async () => {
    const p = part(await flowsOver(net()).sectors());
    const etfs = codes((c) => !listed(c));
    expect(etfs).toHaveLength(272);
    expect(etfs).toContain("00991A");
    expect(sum(p.rows.map(figure))).toBeCloseTo(netOf(listed), 0);
    expect(Math.abs(netOf(() => true) - netOf(listed))).toBeGreaterThan(1e9); // the ETFs' figure is large: had it been summed, the test would see it
    expect(p.notes).toContain("272 of TWSE's rows are not listed companies with an industry (ETFs and the like) and are left out");
  });

  it("total is all listed companies: the sum of the sectors", async () => {
    const p = part(await flowsOver(net()).sectors());
    expect(p.total!.name).toBe("All listed companies");
    expect(Object.keys(p.total!.flows)).toEqual(["institutions"]);
    expect(p.total!.flows.institutions!["1d"]).toBeCloseTo(sum(p.rows.map(figure)), 2);
  });

  it("a listed company with no close (none, or not in the day table) is left out, and the note counts it", async () => {
    const day: DayTable = { ...DAY, rows: DAY.rows.filter((r) => r.code !== "2317").map((r) => (r.code === "2330" ? { ...r, close: null } : r)) };
    const p = part(await flowsOver(net(), day).sectors());
    const without = (code: string): boolean => code !== "2330" && code !== "2317";
    expect(figure(rowOf(p, "24"))).toBeCloseTo(netOf((c) => industryOf.get(c) === "24" && without(c)), 2);
    expect(p.total!.flows.institutions!["1d"]).toBeCloseTo(netOf((c) => listed(c) && without(c)), 0);
    expect(p.notes).toContain("2 listed companies have no close on 2026-12-04 and are left out");
  });

  it("numbers with thousands commas and a leading minus parse; foreign is the foreign investors' and the foreign dealers' shares together", async () => {
    const row = fixtureRow("2330");
    row[col("外陸資買賣超股數(不含外資自營商)")] = "-1,234,567";
    row[col("外資自營商買賣超股數")] = "1,000";
    row[col("投信買賣超股數")] = "12,345";
    row[col("自營商買賣超股數")] = "-2,000";
    row[NET] = "-1,223,222";
    const p = part(await flowsOver(net({ t86: () => text(t86Of([row])) })).sectors());
    const close = closeOf.get("2330")!;
    expect(p.rows).toHaveLength(1);
    expect(figure(rowOf(p, "24"))).toBeCloseTo(-1223222 * close, 2);
    expect(rowOf(p, "24").parts).toEqual({ foreign: expect.closeTo(-1233567 * close, 2), trusts: expect.closeTo(12345 * close, 2), dealers: expect.closeTo(-2000 * close, 2) });
  });

  it("an industry whose listed companies are none of T86's rows is missing, by name, and still counted in of", async () => {
    const companies = [...COMPANIES, { 公司代號: "9998", 公司簡稱: "試驗", 產業別: "32" }];
    const p = part(await flowsOver(net({ companies: () => text(JSON.stringify(companies)) })).sectors());
    expect(p.of).toBe(34);
    expect(p.rows).toHaveLength(33);
    expect(p.missing).toEqual(["文化創意業"]);
  });

  it("an industry code the table lacks keeps the code as its name, and the note counts it", async () => {
    const companies = COMPANIES.map((c) => (c["公司代號"] === "2330" ? { ...c, 產業別: "99" } : c));
    const p = part(await flowsOver(net({ companies: () => text(JSON.stringify(companies)) })).sectors());
    expect(rowOf(p, "99")).toMatchObject({ id: "99", name: "99" });
    expect(figure(rowOf(p, "99"))).toBeCloseTo(netOf((c) => c === "2330"), 2);
    expect(p.notes).toContain("1 industry code is not in the market's table of TWSE's industries and is shown by its code");
  });

  it("a day table dated after T86's: T86 is asked for the day table's date, and TWSE's no-data reply is refused, naming that date", async () => {
    const n = net({ t86: () => text(JSON.stringify({ stat: "很抱歉，沒有符合條件的資料!" })) });
    const r = refused(await flowsOver(n, { ...DAY, date: "2026-12-05" }).sectors());
    expect(n.sent).toEqual([twT86Url("2026-12-05")]);
    expect(n.sent[0]).toContain("date=20261205&");
    expect(r).toMatchObject({ code: "E_VENUE_UNREACHABLE", message: "TWSE has not published the institutions' table for 2026-12-05 yet" });
  });

  it("a T86 that answers for another day than the day table's is refused the same way: one day's shares never meet another day's closes", async () => {
    const r = refused(await flowsOver(net(), { ...DAY, date: "2026-12-05" }).sectors());
    expect(r.message).toBe("TWSE has not published the institutions' table for 2026-12-05 yet");
  });

  it("no day table: refused in the market's words, nothing asked", async () => {
    const n = net();
    const r = refused(await flowsOver(n, null).sectors());
    expect(r).toMatchObject({ code: "E_VENUE_UNREACHABLE", message: "TWSE is not answering: Taiwan's flows cannot be read now" });
    expect(n.sent).toEqual([]);
  });

  it("a T86 or a company list that fails, does not parse or is not of its shape is refused in the market's words", async () => {
    const noNet = { ...T86, fields: T86.fields.slice(0, -1) };
    const cases: Array<Parameters<typeof net>[0]> = [
      { t86: () => text("", 500) }, { t86: () => text("<html>") }, { t86: () => text(JSON.stringify({ stat: "OK", date: T86.date })) },
      { t86: () => text(JSON.stringify(noNet)) }, { t86: () => { throw new Error("paused"); } },
      { companies: () => text("", 503) }, { companies: () => text("{}") }, { companies: () => text("[]") },
    ];
    for (const c of cases) {
      const r = refused(await flowsOver(net(c)).sectors());
      expect(r).toMatchObject({ code: "E_VENUE_UNREACHABLE", message: "TWSE is not answering: Taiwan's flows cannot be read now" });
    }
  });

  it("a T86 whose rows pair with nothing is refused: there is nothing to draw", async () => {
    const r = refused(await flowsOver(net({ t86: () => text(t86Of([fixtureRow("00991A")])) })).sectors());
    expect(r.message).toBe("TWSE is not answering: Taiwan's flows cannot be read now");
  });

  it("T86, on www.twse.com.tw, is asked once, as the Taiwan source asks that host: a timeout is refused, not asked again", async () => {
    const n = net({ t86: (_, k) => { if (k === 1) throw new Error("timeout"); return text(T86_BODY); } });
    expect(refused(await flowsOver(n).sectors()).message).toBe("TWSE is not answering: Taiwan's flows cannot be read now");
    expect(n.sent.filter((u) => u.includes("/fund/T86"))).toHaveLength(1);
    expect(n.sent).not.toContain(TW_COMPANIES_URL);
  });

  it("the company list, on openapi.twse.com.tw, is asked once more after a timeout, and the second answer is read", async () => {
    let asked = 0;
    const n = net({ companies: () => { asked++; if (asked === 1) throw new Error("timeout"); return text(COMPANIES_BODY); } });
    expect(part(await flowsOver(n).sectors()).rows).toHaveLength(33);
    expect(n.sent.filter((u) => u === TW_COMPANIES_URL)).toHaveLength(2);
  });
});

describe("twFlows().stocks()", () => {
  it("the listed companies by net, the largest first for in, limit rows; each opens the Taiwan page under its short name; no ETF", async () => {
    const p = part(await flowsOver(net()).stocks({ sort: "in", limit: 5 }));
    const nets = codes(listed).map((c) => num(T86.data.find((r) => r[0] === c)![NET]!) * closeOf.get(c)!);
    expect(p.rows).toHaveLength(5);
    expect(figure(p.rows[0]!)).toBeCloseTo(Math.max(...nets), 2);
    expect(p.rows.map(figure)).toEqual([...p.rows.map(figure)].sort((a, b) => b - a));
    for (const r of p.rows) {
      expect(listed(r.id)).toBe(true);
      expect(r.name).toBe(nameOf.get(r.id));
      expect(r.opens).toEqual({ venue: "tw", symbol: r.id });
    }
  });

  it("out: the largest outflow first", async () => {
    const p = part(await flowsOver(net()).stocks({ sort: "out", limit: 3 }));
    const nets = codes(listed).map((c) => num(T86.data.find((r) => r[0] === c)![NET]!) * closeOf.get(c)!);
    expect(figure(p.rows[0]!)).toBeCloseTo(Math.min(...nets), 2);
    expect(p.rows.map(figure)).toEqual([...p.rows.map(figure)].sort((a, b) => a - b));
  });

  it("2330's net, its three parts and its turnover, from the fixtures", async () => {
    const row = fixtureRow("2330");
    const close = closeOf.get("2330")!;
    const p = part(await flowsOver(net({ t86: () => text(t86Of([row, fixtureRow("00991A")])) })).stocks({ sort: "in", limit: 30 }));
    expect(p.rows).toHaveLength(1);
    expect(p.rows[0]).toEqual({
      id: "2330", name: "台積電", turnover: tradeValueOf.get("2330"), opens: { venue: "tw", symbol: "2330" },
      flows: { institutions: { "1d": expect.closeTo(num(row[NET]!) * close, 2) } },
      parts: {
        foreign: expect.closeTo((num(row[col("外陸資買賣超股數(不含外資自營商)")]!) + num(row[col("外資自營商買賣超股數")]!)) * close, 2),
        trusts: expect.closeTo(num(row[col("投信買賣超股數")]!) * close, 2),
        dealers: expect.closeTo(num(row[col("自營商買賣超股數")]!) * close, 2),
      },
    });
  });

  it("a share list has no count to be read of; its total and notes are the sector table's", async () => {
    const f = flowsOver(net());
    const s = part(await f.stocks({ sort: "in", limit: 30 }));
    const t = part(await f.sectors());
    expect(s.of).toBeNull();
    expect(s.missing).toEqual([]);
    expect(s.asOf).toBe("2026-12-04");
    expect(s.total).toEqual(t.total);
    expect(s.notes).toEqual(["272 of TWSE's rows are not listed companies with an industry (ETFs and the like) and are left out"]);
  });

  it("refuses as the sector table does", async () => {
    const r = refused(await flowsOver(net({ t86: () => text(JSON.stringify({ stat: "很抱歉，沒有符合條件的資料!" })) }), { ...DAY, date: "2026-12-05" }).stocks({ sort: "in", limit: 30 }));
    expect(r.message).toBe("TWSE has not published the institutions' table for 2026-12-05 yet");
  });
});

describe("twFlows: the two reads kept", () => {
  const MIN = 60_000, DAY_MS = 86_400_000;
  const NOT_OUT = JSON.stringify({ stat: "很抱歉，沒有符合條件的資料!" });
  /** T86 answering for whatever date it is asked */
  const forAskedDate = (url: string): CnReply => text(t86Of(T86.data, /date=(\d{8})/.exec(url)![1]));
  const T86_ASKS = (n: ReturnType<typeof net>): string[] => n.sent.filter((u) => u.includes("/fund/T86"));
  const COMPANY_ASKS = (n: ReturnType<typeof net>): number => n.sent.filter((u) => u === TW_COMPANIES_URL).length;

  it("the sector and stock tables share one T86 and one company list for the day", async () => {
    const n = net();
    const f = flowsOver(n);
    part(await f.sectors());
    part(await f.stocks({ sort: "in", limit: 5 }));
    part(await f.stocks({ sort: "out", limit: 30 }));
    part(await f.sectors());
    expect(n.sent).toEqual([twT86Url("2026-12-04"), TW_COMPANIES_URL]);
  });

  it("asks made at once share one read", async () => {
    const n = net();
    const f = flowsOver(n);
    await Promise.all([f.sectors(), f.stocks({ sort: "in", limit: 5 }), f.sectors()]);
    expect(n.sent).toEqual([twT86Url("2026-12-04"), TW_COMPANIES_URL]);
  });

  it("T86 is asked again when the day table's date changes; the company list at most every seven days", async () => {
    const clock = { now: Date.parse("2026-12-04T10:00:00Z") };
    let day: DayTable = DAY;
    const n = net({ t86: forAskedDate });
    const f = twFlows({ http: n.http, day: async () => day, clock: () => clock.now });
    part(await f.sectors());
    day = { ...DAY, date: "2026-12-07" };
    clock.now += 3 * DAY_MS;
    expect(part(await f.sectors()).asOf).toBe("2026-12-07");
    expect(n.sent).toEqual([twT86Url("2026-12-04"), TW_COMPANIES_URL, twT86Url("2026-12-07")]);
    clock.now += 4 * DAY_MS - 1_000;
    part(await f.stocks({ sort: "in", limit: 30 }));
    expect([T86_ASKS(n).length, COMPANY_ASKS(n)]).toEqual([2, 1]);
    clock.now += 1_000;
    part(await f.sectors());
    expect([T86_ASKS(n).length, COMPANY_ASKS(n)]).toEqual([2, 2]);
  });

  it("a T86 not yet published is kept five minutes: TWSE is not asked again sooner, by either table", async () => {
    const clock = { now: Date.parse("2026-12-05T08:00:00Z") };
    const n = net({ t86: () => text(NOT_OUT) });
    const f = twFlows({ http: n.http, day: async () => ({ ...DAY, date: "2026-12-05" }), clock: () => clock.now });
    const said = "TWSE has not published the institutions' table for 2026-12-05 yet";
    expect(refused(await f.sectors()).message).toBe(said);
    clock.now += 5 * MIN - 1_000;
    expect(refused(await f.stocks({ sort: "in", limit: 30 })).message).toBe(said);
    expect(refused(await f.sectors()).message).toBe(said);
    expect(n.sent).toEqual([twT86Url("2026-12-05")]);
    clock.now += 1_000;
    refused(await f.sectors());
    expect(n.sent).toEqual([twT86Url("2026-12-05"), twT86Url("2026-12-05")]);
  });

  it("a T86 or a company list that fails is not kept: the next ask asks again", async () => {
    const n = net({ t86: (_, k) => (k === 1 ? text("", 500) : text(T86_BODY)) });
    const f = flowsOver(n);
    refused(await f.sectors());
    part(await f.sectors());
    expect(T86_ASKS(n)).toHaveLength(2);
    let first = true;
    const m = net({ companies: () => { if (first) { first = false; return text("", 503); } return text(COMPANIES_BODY); } });
    const g = flowsOver(m);
    refused(await g.sectors());
    part(await g.sectors());
    expect([T86_ASKS(m).length, COMPANY_ASKS(m)]).toEqual([1, 2]);
  });
});
