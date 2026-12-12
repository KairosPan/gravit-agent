import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CnHttp, CnReply } from "../../src/live/cn-http.ts";
import { creationsOf, SSGA_PACE_MS, ssgaUrl, US_SECTOR_FUNDS, usCreations } from "../../src/live/flows-us.ts";
import { LOCAL_HOSTS, localHosts, SSGA_HOST } from "../../src/live/local-http.ts";
import { xlsxRows } from "../../src/live/xlsx-rows.ts";

const XLC = new Uint8Array(readFileSync(new URL("../fixtures/flows/us-ssga-xlc.xlsx", import.meta.url)));
const TICKERS = ["XLK", "XLF", "XLE", "XLV", "XLY", "XLP", "XLI", "XLB", "XLU", "XLRE", "XLC"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** the date `i` days before 2026-12-03, as State Street writes it (`03-Dec-2026`) */
const day = (i: number): string => {
  const d = new Date(Date.UTC(2026, 11, 3 - i));
  return `${String(d.getUTCDate()).padStart(2, "0")}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()}`;
};
const HEAD: string[][] = [["Fund Name:", "The Test Select Sector SPDR® Fund"], ["Ticker Symbol:", "XLT"], [], ["Date", "NAV", "Shares Outstanding", "Total Net Assets"]];
/** a sheet's rows: the head, then one row a day newest first, each [NAV, shares] ("" a blank cell), total net assets NAV × shares; then `tail` */
function sheetOf(days: Array<[nav: number | string, shares: number | string]>, tail: string[][] = []): string[][] {
  const rows = days.map(([nav, shares], i) => [
    day(i), String(nav), String(shares), typeof nav === "number" && typeof shares === "number" ? String(nav * shares) : "",
  ]);
  return [...HEAD, ...rows, ...tail];
}
/** NAV 10 every day, the given shares */
const at10 = (shares: Array<number | string>): Array<[number, number | string]> => shares.map((s) => [10, s]);

describe("creationsOf", () => {
  it("d1 is the latest day's change in shares times its NAV; asOf, NAV and total net assets are the latest day's", () => {
    expect(creationsOf(sheetOf(at10([100, 90, 90, 80])))).toEqual({ asOf: "2026-12-03", nav: 10, assets: 1000, d1: 100, d5: null, d20: null });
  });
  it("d5 is the sum of five days' changes, each at its own day's NAV", () => {
    const c = creationsOf(sheetOf([[10, 100], [11, 90], [12, 90], [13, 80], [14, 75], [15, 60], [16, 50]]));
    // (100-90)*10 + (90-90)*11 + (90-80)*12 + (80-75)*13 + (75-60)*14; at the latest NAV alone it would be 400
    expect(c).toMatchObject({ d1: 100, d5: 495, d20: null });
  });
  it("d20 needs 21 days with shares: twenty give null", () => {
    const shares = Array.from({ length: 21 }, (_, i) => 300 - 10 * i);
    expect(creationsOf(sheetOf(at10(shares)))).toMatchObject({ d1: 100, d5: 500, d20: 2000 });
    expect(creationsOf(sheetOf(at10(shares.slice(0, 20))))).toMatchObject({ d1: 100, d5: 500, d20: null });
  });
  it("a day with a blank shares cell is skipped, never read as 0: the day before is the next day down with shares", () => {
    expect(creationsOf(sheetOf(at10([100, "", 90, 80])))).toMatchObject({ asOf: "2026-12-03", d1: 100 });
    expect(creationsOf(sheetOf(at10([100, "-", 90, 80])))).toMatchObject({ d1: 100 });
    // a skipped day is not one of the 21: twenty-one days with shares and one without still give d20
    const shares: Array<number | string> = Array.from({ length: 21 }, (_, i) => 300 - 10 * i);
    shares.splice(3, 0, "");
    expect(creationsOf(sheetOf(at10(shares)))).toMatchObject({ d20: 2000 });
  });
  it("a latest day with a blank shares cell: asOf is the next day's", () => {
    expect(creationsOf(sheetOf(at10(["", 100, 90])))).toMatchObject({ asOf: "2026-12-02", d1: 100 });
  });
  it("a blank NAV on an older day: that day's creation is not given, so no window holding it is", () => {
    const c = creationsOf(sheetOf([[10, 100], [10, 90], ["", 80], [10, 70], [10, 60], [10, 50], [10, 40]]));
    expect(c).toMatchObject({ d1: 100, d5: null, d20: null });
  });
  it("a latest day without its NAV or its total net assets is not read", () => {
    expect(creationsOf(sheetOf([["", 100], [10, 90]]))).toBeNull();
    const rows = sheetOf(at10([100, 90]));
    rows[HEAD.length]![3] = "";
    expect(creationsOf(rows)).toBeNull();
  });
  it("trailing empty rows and footnote rows are ignored", () => {
    const days = at10([100, 90, 90, 80, 70, 65, 60, 50]);
    const tail = [
      [], ["", "", "", ""],
      ["Important Risk Information  "],
      ["Past performance is not a guarantee of future results.", "", "1.5", "2"],
      ["Inception date 18-Jun-2018", "", "", ""],
    ];
    const c = creationsOf(sheetOf(days, tail));
    expect(c).toEqual(creationsOf(sheetOf(days)));
    expect(c).toMatchObject({ d1: 100, d5: 350, d20: null });
  });
  it("the columns are found by the header's names, wherever they stand", () => {
    const rows = [["Ticker Symbol:", "XLT"], ["Total Net Assets", "Date", "Shares Outstanding", "NAV"], ["1000", day(0), "100", "10"], ["900", day(1), "90", "10"]];
    expect(creationsOf(rows)).toEqual({ asOf: "2026-12-03", nav: 10, assets: 1000, d1: 100, d5: null, d20: null });
  });
  it("rows without the header, or without one of its four columns, or without a dated row, are not read", () => {
    expect(creationsOf([])).toBeNull();
    expect(creationsOf(sheetOf(at10([100, 90])).slice(HEAD.length))).toBeNull();
    expect(creationsOf([["Date", "NAV", "Shares Outstanding"], [day(0), "10", "100"]])).toBeNull();
    expect(creationsOf(sheetOf([]))).toBeNull();
  });
  it("days that are not newest first are not read", () => {
    const rows = sheetOf(at10([100, 90, 80]));
    const [a, b] = [rows[HEAD.length]!, rows[HEAD.length + 1]!];
    rows[HEAD.length] = b;
    rows[HEAD.length + 1] = a;
    expect(creationsOf(rows)).toBeNull();
  });
  it("a split is no creation: every window holding the day is withheld and named, a window without it keeps its figure", () => {
    // 2-for-1 on 2026-12-01 (the third day down): the shares double and the NAV halves, which (shares × NAV) would read as 50% of the fund
    // flowing in. 1d does not hold that day; 5d does; 20d is not reached by seven days and is not the split's to name
    const two = creationsOf(sheetOf([[10, 210], [10, 205], [10, 200], [20, 100], [20, 98], [20, 96], [20, 94]]));
    expect(two).toMatchObject({ asOf: "2026-12-03", d1: 50, d5: null, d20: null, split: { on: "2026-12-01", windows: ["5d"] } });
    // on the latest day, with 21 days: every window holds it
    const shares = Array.from({ length: 21 }, (_, i) => 300 - 10 * i);
    const latest = sheetOf([[5, 600], ...shares.slice(1).map((s): [number, number] => [10, s])]);
    expect(creationsOf(latest)).toMatchObject({ d1: null, d5: null, d20: null, split: { on: "2026-12-03", windows: ["1d", "5d", "20d"] } });
    // a reverse split: the shares halve, the NAV doubles
    expect(creationsOf(sheetOf([[10, 50], [10, 50], [5, 100], [5, 100], [5, 100], [5, 100], [5, 100]]))).toMatchObject({ d1: 0, d5: null, split: { on: "2026-12-02", windows: ["5d"] } });
  });
  it("a large creation is no split: the shares up by half with the NAV where it was, or the NAV not moving about as far the other way", () => {
    expect(creationsOf(sheetOf(at10([160, 100, 100])))).toEqual({ asOf: "2026-12-03", nav: 10, assets: 1600, d1: 600, d5: null, d20: null });
    // shares × 2 and NAV × 0.8: the product 1.6 is outside 0.9 to 1.1
    expect(creationsOf(sheetOf([[8, 200], [10, 100]]))).toEqual({ asOf: "2026-12-03", nav: 8, assets: 1600, d1: 800, d5: null, d20: null });
    // the product at the edges of 0.9 to 1.1: a split at 2 × 0.45 and 2 × 0.55, a creation at 2 × 0.44 and 2 × 0.56
    for (const nav of [4.5, 5.5]) expect(creationsOf(sheetOf([[nav, 200], [10, 100]]))).toMatchObject({ d1: null, split: { on: "2026-12-03", windows: ["1d"] } });
    for (const nav of [4.4, 5.6]) expect(creationsOf(sheetOf([[nav, 200], [10, 100]]))?.d1).toBeCloseTo(100 * nav, 6);
  });
  it("State Street's XLC file: asOf 2026-12-03, the day's NAV and total net assets, and the three windows", () => {
    // d1, d5 and d20 worked out from the sheet's XML apart from this reader: (2.0495E8 - 2.05E8) * 108.63869 for the day, and so on
    expect(creationsOf(xlsxRows(XLC)!)).toEqual({
      asOf: "2026-12-03", nav: 108.63869, assets: 22265499445.75, d1: -5431934.5, d5: -153532154.1, d20: -395848117.1,
    });
  });
});

describe("the funds and their files", () => {
  it("the eleven Select Sector SPDRs, each named by its sector, in the table's order", () => {
    expect(US_SECTOR_FUNDS.map((f) => `${f.ticker} ${f.name}`)).toEqual([
      "XLK Technology", "XLF Financials", "XLE Energy", "XLV Health care", "XLY Consumer discretionary", "XLP Consumer staples",
      "XLI Industrials", "XLB Materials", "XLU Utilities", "XLRE Real estate", "XLC Communication services",
    ]);
  });
  it("each file's URL is State Street's navhist file at its own address (not the one that redirects), the ticker in lower case; the host joins the shared guard", () => {
    expect(ssgaUrl("XLRE")).toBe("https://www.ssga.com/library-content/products/fund-data/etfs/us/navhist-us-en-xlre.xlsx");
    expect(SSGA_HOST).toBe("www.ssga.com");
    expect(LOCAL_HOSTS).toContain(SSGA_HOST);
  });
});

describe("usCreations().funds()", () => {
  afterEach(() => { vi.useRealTimers(); });

  /** a fake network: what each URL answers (the XLC file unless `answer` says otherwise), the URLs asked and how many were in flight at once */
  function net(answer: (url: string, n: number) => CnReply | Promise<CnReply> = () => ({ status: 200, bytes: XLC })) {
    const sent: string[] = [];
    const inits: Array<Parameters<CnHttp>[1]> = [];
    let flying = 0;
    let most = 0;
    const http: CnHttp = async (url, init) => {
      sent.push(url);
      inits.push(init);
      flying++;
      most = Math.max(most, flying);
      try {
        await Promise.resolve();
        return await answer(url, sent.filter((u) => u === url).length);
      } finally { flying--; }
    };
    return { http, sent, inits, most: () => most };
  }
  const urlOf = (t: string): string => ssgaUrl(t);

  it("asks the eleven files one at a time, in the table's order, each bounded at 8 s and 2 MB; each read is the file's creations", async () => {
    const n = net();
    const r = await usCreations({ http: n.http, paceMs: 0 }).funds();
    expect(n.sent).toEqual(TICKERS.map(urlOf));
    expect(n.most()).toBe(1);
    for (const init of n.inits) expect(init).toMatchObject({ timeoutMs: 8_000, maxBytes: 2_000_000 });
    expect(r.missing).toEqual([]);
    expect([...r.got.keys()]).toEqual(TICKERS);
    expect(r.got.get("XLC")).toEqual(creationsOf(xlsxRows(XLC)!));
  });
  it("300 ms apart", async () => {
    vi.useFakeTimers();
    const n = net();
    const done = usCreations({ http: n.http }).funds();
    await vi.advanceTimersByTimeAsync(0);
    expect(n.sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(SSGA_PACE_MS - 1);
    expect(n.sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(n.sent).toHaveLength(2);
    await vi.runAllTimersAsync();
    expect((await done).got.size).toBe(11);
    expect(SSGA_PACE_MS).toBe(300);
  });
  it("a file that answers 404 is missing; the others are read", async () => {
    const n = net((url) => (url === urlOf("XLE") ? { status: 404, bytes: new Uint8Array() } : { status: 200, bytes: XLC }));
    const r = await usCreations({ http: n.http, paceMs: 0 }).funds();
    expect(r.missing).toEqual(["XLE"]);
    expect(r.got.size).toBe(10);
    expect(r.got.has("XLE")).toBe(false);
    expect(n.sent).toHaveLength(11);
  });
  it("a reply that is not such a file is missing, as is one that fails", async () => {
    const page = new TextEncoder().encode("<!DOCTYPE html><html><body>Maintenance</body></html>");
    const n = net((url) => {
      if (url === urlOf("XLV")) return { status: 200, bytes: page };
      if (url === urlOf("XLY")) throw new Error("too-large");
      return { status: 200, bytes: XLC };
    });
    const r = await usCreations({ http: n.http, paceMs: 0 }).funds();
    expect(r.missing).toEqual(["XLV", "XLY"]);
    expect(r.got.size).toBe(9);
  });
  it("three files in a row that are not such files stop the read: the funds not asked are missing", async () => {
    const page = new TextEncoder().encode("<!DOCTYPE html><html><body>Page not found</body></html>");
    // every file answering 404, a 5xx or a page: three asked, the eleven missing
    for (const answer of [(): CnReply => ({ status: 404, bytes: new Uint8Array() }), (): CnReply => ({ status: 503, bytes: new Uint8Array() }), (): CnReply => ({ status: 200, bytes: page })]) {
      const n = net(answer);
      const r = await usCreations({ http: n.http, paceMs: 0 }).funds();
      expect(n.sent).toEqual(TICKERS.slice(0, 3).map(urlOf));
      expect(r.got.size).toBe(0);
      expect(r.missing).toEqual(TICKERS);
    }
    // a file read after the first: the three after it stop the read there
    const stop = net((url) => ([urlOf("XLF"), urlOf("XLE"), urlOf("XLV")].includes(url) ? { status: 404, bytes: new Uint8Array() } : { status: 200, bytes: XLC }));
    const stopped = await usCreations({ http: stop.http, paceMs: 0 }).funds();
    expect(stop.sent).toEqual(TICKERS.slice(0, 4).map(urlOf));
    expect([...stopped.got.keys()]).toEqual(["XLK"]);
    expect(stopped.missing).toEqual(TICKERS.slice(1));
    // two in a row, then a file: the count starts again and every file is asked
    const n = net((url) => ([urlOf("XLF"), urlOf("XLE"), urlOf("XLY"), urlOf("XLP")].includes(url) ? { status: 404, bytes: new Uint8Array() } : { status: 200, bytes: XLC }));
    const r = await usCreations({ http: n.http, paceMs: 0 }).funds();
    expect(n.sent).toHaveLength(11);
    expect(r.missing).toEqual(["XLF", "XLE", "XLY", "XLP"]);
  });
  it("a timeout is asked once more", async () => {
    const n = net((url, k) => {
      if (url === urlOf("XLK") && k === 1) throw new Error("timeout");
      return { status: 200, bytes: XLC };
    });
    const r = await usCreations({ http: n.http, paceMs: 0 }).funds();
    expect(n.sent.filter((u) => u === urlOf("XLK"))).toHaveLength(2);
    expect(r.missing).toEqual([]);
  });
  it("a file that never answers (a timeout, or a network error, after its retry) stops the read: it and the rest are missing", async () => {
    for (const failure of [() => new Error("timeout"), () => new TypeError("fetch failed")]) {
      const n = net((url) => {
        if (url === urlOf("XLE")) throw failure();
        return { status: 200, bytes: XLC };
      });
      const r = await usCreations({ http: n.http, paceMs: 0 }).funds();
      // three files asked, the third twice (its one retry), none after it
      expect(n.sent).toEqual([urlOf("XLK"), urlOf("XLF"), urlOf("XLE"), urlOf("XLE")]);
      expect([...r.got.keys()]).toEqual(["XLK", "XLF"]);
      expect(r.missing).toEqual(TICKERS.slice(2));
    }
  });
  it("a 403 pauses the host: the rest are missing and never asked, and the next read asks nothing for 15 minutes", async () => {
    let t = Date.parse("2026-12-05T15:00:00Z");
    const n = net((url) => (url === urlOf("XLF") ? { status: 403, bytes: new Uint8Array() } : { status: 200, bytes: XLC }));
    const us = usCreations({ http: n.http, clock: () => t, paceMs: 0 });
    const r = await us.funds();
    expect(n.sent).toEqual([urlOf("XLK"), urlOf("XLF")]);
    expect([...r.got.keys()]).toEqual(["XLK"]);
    expect(r.missing).toEqual(TICKERS.slice(1));
    const again = await us.funds();
    expect(n.sent).toHaveLength(2);
    expect(again.missing).toEqual(TICKERS);
    expect(again.got.size).toBe(0);
    t += 15 * 60_000;
    await us.funds();
    expect(n.sent.length).toBeGreaterThan(2);
  });
  it("a 429 or a redirect stops the read as a 403 does", async () => {
    for (const status of [429, 302]) {
      const n = net((url) => (url === urlOf("XLK") ? { status, bytes: new Uint8Array() } : { status: 200, bytes: XLC }));
      const r = await usCreations({ http: n.http, paceMs: 0 }).funds();
      expect(n.sent).toEqual([urlOf("XLK")]);
      expect(r.missing).toEqual(TICKERS);
    }
  });
  it("its asks pass the market's shared guard", async () => {
    const n = net();
    const r = await usCreations({ http: localHosts(n.http), paceMs: 0 }).funds();
    expect(r.got.size).toBe(11);
  });
});
