/** STATE STREET: the US sector funds' creations and redemptions for the flows read (flows.ts), from the issuer's daily file of each of the
 * eleven Select Sector SPDRs (`navhist-us-en-<ticker>.xlsx`: Date, NAV, Shares Outstanding, Total Net Assets, one row a day, newest first,
 * a day behind). A day's creation is (shares that day − shares the day before) × NAV that day, the day before being the next row down
 * that has a shares figure; 1d, 5d and 20d are the sums of the latest one, five and twenty days, to the cent; `asOf` is the latest day's
 * date. A figure the file does not give is null, never 0: a day without shares is skipped, and a window holding a day without its NAV,
 * or reaching past the file's days, is null. A split is no creation: a day whose shares moved by half again or more (or to two thirds or
 * less) while the fund's value (shares × NAV) stayed within a tenth of the day before's is a split, every window holding it is null, and
 * the windows so withheld are named with the day (`split`). The files are read one at a time, SSGA_PACE_MS apart, each bounded at 8 s and
 * 2 MB, through `politeHosts` limited to State Street's host (inside whatever shared guard the core hands in as `http`): a 403, a 429, a
 * 451 or a redirect stops the read, as does a file that times out (or fails on the network) after its one retry, and every fund not read
 * by then is missing; a fund whose file answers another status, or is not such a file, is missing and the read goes on, until
 * SSGA_MISSES_STOP files in a row have been: then it stops there, and the funds not asked are missing. */
import type { CnHttp, CnReply } from "./cn-http.ts";
import { politeHosts, retryOnce, SSGA_HOST } from "./local-http.ts";
import { XLSX_MAX_FILE_BYTES, xlsxRows } from "./xlsx-rows.ts";

/** the eleven Select Sector SPDRs, each named by its sector, in the US table's order */
export const US_SECTOR_FUNDS: readonly { ticker: string; name: string }[] = [
  { ticker: "XLK", name: "Technology" }, { ticker: "XLF", name: "Financials" }, { ticker: "XLE", name: "Energy" },
  { ticker: "XLV", name: "Health care" }, { ticker: "XLY", name: "Consumer discretionary" }, { ticker: "XLP", name: "Consumer staples" },
  { ticker: "XLI", name: "Industrials" }, { ticker: "XLB", name: "Materials" }, { ticker: "XLU", name: "Utilities" },
  { ticker: "XLRE", name: "Real estate" }, { ticker: "XLC", name: "Communication services" },
];

/** the pause between two files */
export const SSGA_PACE_MS = 300;
export const SSGA_TIMEOUT_MS = 8_000;
/** the files' own address (`/us/en/intermediary/library-content/…` answers a redirect to it, which would pause the host) */
const BASE = `https://${SSGA_HOST}/library-content/products/fund-data/etfs/us`;
const HEADERS = { accept: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, */*" };

/** a fund's daily file */
export const ssgaUrl = (ticker: string): string => `${BASE}/navhist-us-en-${ticker.toLowerCase()}.xlsx`;

/** the files in a row that are not such files (another status, a page, a failure) after which the read stops: the funds not asked are
 * missing. A host that has moved its files answers every one so: three asks, not eleven, each time the read is made */
export const SSGA_MISSES_STOP = 3;

/** a window of a fund's creations */
export type FundWindow = "1d" | "5d" | "20d";
/** one fund's creations less redemptions in dollars by window, as of its latest day, with that day's NAV and total net assets; `split`
 * when a split falls inside a window the file reaches: its day and the windows withheld for it */
export interface FundCreations {
  asOf: string; nav: number; assets: number; d1: number | null; d5: number | null; d20: number | null;
  split?: { on: string; windows: FundWindow[] };
}

/** the header's four columns, found by name */
const COLUMNS = { date: "Date", nav: "NAV", shares: "Shares Outstanding", assets: "Total Net Assets" } as const;
/** the most days a window reaches back: twenty creations need twenty-one days with shares */
const DAYS = 21;
const MONTHS: Record<string, number> = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

/** a date as the file writes it (`03-Dec-2026`) as an ISO date, or null */
function isoDate(s: string | undefined): string | null {
  const m = /^([0-9]{1,2})-([A-Za-z]{3})-([0-9]{4})$/.exec((s ?? "").trim());
  if (!m) return null;
  const month = MONTHS[m[2]!.toLowerCase()];
  const date = Number(m[1]);
  if (month === undefined) return null;
  const t = new Date(Date.UTC(Number(m[3]), month, date));
  return t.getUTCMonth() === month && t.getUTCDate() === date ? t.toISOString().slice(0, 10) : null;
}
/** a cell's number, written plain or with an exponent (`6.83011794E8`); a blank, a dash or words are none, never 0 */
function numberOf(s: string | undefined): number | null {
  const t = (s ?? "").trim();
  if (!/^-?(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][-+]?[0-9]+)?$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}
/** dollars to the cent (never -0) */
const cents = (x: number): number => Math.round(x * 100) / 100 + 0;

/** a day's shares against the day before's at which the change may be a split, up or down */
const SPLIT_UP = 1.5, SPLIT_DOWN = 0.67;
/** how near the fund's value (shares × NAV) must stay to the day before's for such a change to be a split, not a creation */
const SPLIT_VALUE_LOW = 0.9, SPLIT_VALUE_HIGH = 1.1;
/** whether the shares moved from `before` to `day` by a split: by half again or more (or to two thirds or less), while the NAV moved the
 * other way about as far, so the fund's value stayed within a tenth of the day before's */
function isSplit(day: { shares: number; nav: number | null }, before: { shares: number; nav: number | null }): boolean {
  if (day.nav === null || before.nav === null || !(day.nav > 0) || !(before.nav > 0) || !(before.shares > 0)) return false;
  const shares = day.shares / before.shares;
  if (shares < SPLIT_UP && shares > SPLIT_DOWN) return false;
  const value = (day.shares * day.nav) / (before.shares * before.nav);
  return value >= SPLIT_VALUE_LOW && value <= SPLIT_VALUE_HIGH;
}

/** a fund's creations from its file's rows (xlsx-rows.ts): the header found by its four names, then the latest 21 days that have a shares
 * figure, newest first. Null when there is no header, no such day, the latest day has no NAV or total net assets, or the days are not
 * newest first. A window holding a split day is null, and `split` names the latest such day and the windows withheld for it. */
export function creationsOf(rows: string[][]): FundCreations | null {
  const names = Object.values(COLUMNS);
  const h = rows.findIndex((r) => names.every((name) => r.some((c) => c.trim() === name)));
  if (h < 0) return null;
  const head = rows[h]!.map((c) => c.trim());
  const col = { date: head.indexOf(COLUMNS.date), nav: head.indexOf(COLUMNS.nav), shares: head.indexOf(COLUMNS.shares), assets: head.indexOf(COLUMNS.assets) };
  const days: Array<{ date: string; nav: number | null; shares: number; assets: number | null }> = [];
  for (const r of rows.slice(h + 1)) {
    if (days.length === DAYS) break;
    // an empty row, a footnote, a day without shares: not a day of the read
    const date = isoDate(r[col.date]), shares = numberOf(r[col.shares]);
    if (date === null || shares === null) continue;
    if (days.length > 0 && date >= days[days.length - 1]!.date) return null;
    days.push({ date, nav: numberOf(r[col.nav]), shares, assets: numberOf(r[col.assets]) });
  }
  const latest = days[0];
  if (!latest || latest.nav === null || latest.assets === null) return null;
  /** the days (by their place, newest 0) whose change from the day before is a split */
  const splits = days.slice(0, -1).flatMap((day, i) => (isSplit(day, days[i + 1]!) ? [i] : []));
  /** the latest `n` days' creations summed; null when the file has fewer than n + 1 days with shares, one of the n has no NAV or is a split */
  const sum = (n: number): number | null => {
    if (days.length < n + 1 || splits.some((i) => i < n)) return null;
    let total = 0;
    for (let i = 0; i < n; i++) {
      const day = days[i]!, before = days[i + 1]!;
      if (day.nav === null) return null;
      total += (day.shares - before.shares) * day.nav;
    }
    return cents(total);
  };
  const windows: Array<[FundWindow, number]> = [["1d", 1], ["5d", 5], ["20d", DAYS - 1]];
  // the windows the file reaches that hold a split: withheld for it, and named
  const withheld = windows.filter(([, n]) => days.length >= n + 1 && splits.some((i) => i < n)).map(([w]) => w);
  return {
    asOf: latest.date, nav: latest.nav, assets: latest.assets, d1: sum(1), d5: sum(5), d20: sum(DAYS - 1),
    ...(withheld.length ? { split: { on: days[splits[0]!]!.date, windows: withheld } } : {}),
  };
}

/** a status by which the host has said no: the read stops */
const saysNo = (status: number): boolean => status === 403 || status === 429 || status === 451 || (status >= 300 && status < 400);

export function usCreations(deps: { http: CnHttp; clock?: () => number; paceMs?: number }): {
  funds(): Promise<{ got: Map<string, FundCreations>; missing: string[] }>;
} {
  const http = politeHosts(deps.http, [SSGA_HOST], deps.clock ? { clock: deps.clock } : {});
  const paceMs = deps.paceMs ?? SSGA_PACE_MS;
  const sleep = (ms: number): Promise<void> => new Promise((go) => { const h = setTimeout(go, ms); (h as { unref?: () => void }).unref?.(); });

  /** one fund's file: its creations; null when it answers another status, fails otherwise or is not such a file; "stop" when the host
   * has said no or is paused, or has not answered (a timeout or a network error, after the one retry): the next file would wait as long */
  async function read(ticker: string): Promise<FundCreations | null | "stop"> {
    let reply: CnReply;
    try {
      reply = await retryOnce(() => http(ssgaUrl(ticker), { timeoutMs: SSGA_TIMEOUT_MS, maxBytes: XLSX_MAX_FILE_BYTES, headers: HEADERS }));
    } catch (e) {
      return (e as Error)?.message === "paused" || (e as Error)?.message === "timeout" || e instanceof TypeError ? "stop" : null;
    }
    if (saysNo(reply.status)) return "stop";
    if (reply.status !== 200) return null;
    const rows = xlsxRows(reply.bytes);
    return rows === null ? null : creationsOf(rows);
  }

  return {
    /** the eleven files, one at a time in the table's order: each fund read by its ticker, the rest missing by ticker; the read stops at a
     * "stop" or at the SSGA_MISSES_STOP-th file in a row that is not such a file */
    async funds() {
      const got = new Map<string, FundCreations>();
      const missing: string[] = [];
      let stopped = false;
      /** the files in a row that were not such files */
      let misses = 0;
      for (const [i, fund] of US_SECTOR_FUNDS.entries()) {
        if (!stopped) {
          if (i > 0 && paceMs > 0) await sleep(paceMs);
          const r = await read(fund.ticker);
          if (r === "stop") stopped = true;
          else if (r !== null) { got.set(fund.ticker, r); misses = 0; continue; }
          else if (++misses >= SSGA_MISSES_STOP) stopped = true;
        }
        missing.push(fund.ticker);
      }
      return { got, missing };
    },
  };
}
