/** TWSE: Taiwan's institutional net buying for the flows read (flows.ts), by industry and by share, from three of TWSE's tables of one day:
 * T86 (三大法人買賣超日報: each security's net shares bought by foreign investors, foreign dealers, investment trusts and dealers, and by the
 * three groups together), the listed companies (`t187ap03_L`: each company's short name and industry code) and the day table
 * (`STOCK_DAY_ALL`: each close and trade value), the last being the Taiwan source's kept copy, handed in as `day`, never a second read. A
 * share's figure is its net shares × its close, in TWD to the cent, and so is each of its `parts` (foreign investors with the foreign
 * dealers, the trusts, the dealers); an industry's figures are the sums over its listed companies, a sum of this market's own. T86 is asked
 * for the day table's own date and must answer for it: after a close the day table may turn to the new day before T86 for it is out, and the
 * read then refuses, naming the date, rather than pair one day's shares with another day's closes. A row of T86 that is not a listed company
 * with an industry (ETFs and the like), has no close or lacks a figure is left out and counted in a note. Each table is one ask, bounded at
 * 8 s and 2 MB: T86 first, asked once (www.twse.com.tw, which the Taiwan source also asks once), then the company list, asked once more
 * after a timeout, only once T86 has answered for the day. The two are kept in memory and shared by the sector and stock tables, and by
 * asks made at once: T86 until the day table's date changes, the company list at most TW_COMPANIES_KEEP_MS; a day whose T86 is not out yet
 * is refused again without asking for TW_NOT_OUT_KEEP_MS; a failure is not kept here (the flows source keeps a refusal a minute). A
 * refusal is in the market's words, never a source's text, a URL or a thrown message. */
import { isRefusal, type Refusal } from "../core/errors.ts";
import { no } from "../refuse.ts";
import type { CnHttp } from "./cn-http.ts";
import { FLOW_SOURCE, sortRows, type FlowPart, type FlowRow } from "./flows.ts";
import { politeHosts, retryOnce, TWSE_HOSTS } from "./local-http.ts";
import { TW_ID } from "./taiwan.ts";
import { TW_CODE, type DayTable } from "./tw-parse.ts";

/** TWSE's industry codes (the company list's `產業別`) and their names, kept in Chinese as the source's */
export const TW_INDUSTRIES: Record<string, string> = {
  "01": "水泥工業", "02": "食品工業", "03": "塑膠工業", "04": "紡織纖維", "05": "電機機械", "06": "電器電纜", "08": "玻璃陶瓷", "09": "造紙工業",
  "10": "鋼鐵工業", "11": "橡膠工業", "12": "汽車工業", "14": "建材營造業", "15": "航運業", "16": "觀光餐旅", "17": "金融保險業", "18": "貿易百貨業",
  "19": "綜合", "20": "其他業", "21": "化學工業", "22": "生技醫療業", "23": "油電燃氣業", "24": "半導體業", "25": "電腦及週邊設備業", "26": "光電業",
  "27": "通信網路業", "28": "電子零組件業", "29": "電子通路業", "30": "資訊服務業", "31": "其他電子業", "32": "文化創意業", "33": "農業科技業",
  "34": "電子商務", "35": "綠能環保", "36": "數位雲端", "37": "運動休閒", "38": "居家生活", "91": "存託憑證",
};

/** T86's host, asked once a read (no second ask after a timeout), as the Taiwan source asks it */
const T86_HOST = "www.twse.com.tw";
/** T86 for one day (`YYYY-MM-DD`): every security but the warrants (`ALLBUT0999`) */
export const twT86Url = (date: string): string =>
  `https://${T86_HOST}/rwd/zh/fund/T86?date=${date.replaceAll("-", "")}&selectType=ALLBUT0999&response=json`;
/** the listed companies, each with its short name and industry code (1.3 MB on 2026-12-05) */
export const TW_COMPANIES_URL = "https://openapi.twse.com.tw/v1/opendata/t187ap03_L";
export const TW_FLOWS_TIMEOUT_MS = 8_000;
/** the company list is kept at most a week; a day's T86 that is not out yet is not asked again for five minutes */
export const TW_COMPANIES_KEEP_MS = 7 * 86_400_000;
export const TW_NOT_OUT_KEEP_MS = 300_000;
const BODY_LIMIT = 2 * 1024 * 1024;
const TOTAL_NAME = "All listed companies";

const SOURCE = FLOW_SOURCE.institutions;
const unavailable = (): Refusal => no("E_VENUE_UNREACHABLE", { venue: SOURCE, message: "TWSE is not answering: Taiwan's flows cannot be read now" });
const unpublished = (date: string): Refusal =>
  no("E_VENUE_UNREACHABLE", { venue: SOURCE, message: `TWSE has not published the institutions' table for ${date} yet` });

/** the columns of T86 the read takes, found by their names */
const T86_COLUMNS = {
  code: "證券代號", foreign: "外陸資買賣超股數(不含外資自營商)", foreignDealers: "外資自營商買賣超股數", trusts: "投信買賣超股數",
  dealers: "自營商買賣超股數", net: "三大法人買賣超股數",
} as const;
/** one security's net shares: the three groups' together and each group's; null where TWSE gave no figure */
interface Shares { code: string; net: number | null; foreign: number | null; trusts: number | null; dealers: number | null }
/** one listed company of the read, its figures in TWD, unrounded */
interface Stock { code: string; name: string; industry: string; turnover: number | null; net: number; foreign: number; trusts: number; dealers: number }

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const json = (text: string): unknown => { try { return JSON.parse(text); } catch { return undefined; } };
/** TWD to the cent (never -0) */
const cents = (x: number): number => Math.round(x * 100) / 100 + 0;
const plus = (a: number | null, b: number | null): number | null => (a === null || b === null ? null : a + b);
const thousands = (n: number): string => n.toLocaleString("en-US");

/** shares as TWSE writes them ("-19,000,890", "51,817,000", "0"); null for anything else */
function sharesOf(v: unknown): number | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  return /^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)$/.test(s) ? Number(s.replaceAll(",", "")) : null;
}

/** T86: its date and each security's shares; "unpublished" when TWSE says it has no table for the day (a `stat` other than "OK", as it
 * answers a day not yet out); null for anything else, a table without one of the columns the read takes among it */
function parseT86(text: string): { date: string; rows: Shares[] } | "unpublished" | null {
  const v = json(text);
  if (!isRecord(v) || typeof v.stat !== "string") return null;
  if (v.stat !== "OK") return "unpublished";
  const d = typeof v.date === "string" ? /^(\d{4})(\d{2})(\d{2})$/.exec(v.date) : null;
  if (!d || !Array.isArray(v.fields) || !Array.isArray(v.data)) return null;
  const fields: unknown[] = v.fields;
  const at = { code: 0, foreign: 0, foreignDealers: 0, trusts: 0, dealers: 0, net: 0 };
  for (const key of Object.keys(at) as Array<keyof typeof at>) {
    at[key] = fields.indexOf(T86_COLUMNS[key]);
    if (at[key] < 0) return null;
  }
  const rows: Shares[] = [];
  for (const r of v.data) {
    if (!Array.isArray(r)) continue;
    const code = typeof r[at.code] === "string" ? (r[at.code] as string).trim() : "";
    if (!TW_CODE.test(code)) continue;
    rows.push({
      code, net: sharesOf(r[at.net]), foreign: plus(sharesOf(r[at.foreign]), sharesOf(r[at.foreignDealers])),
      trusts: sharesOf(r[at.trusts]), dealers: sharesOf(r[at.dealers]),
    });
  }
  return { date: `${d[1]}-${d[2]}-${d[3]}`, rows };
}

/** the company list: each listed company's short name and industry code ("" for none) by its code; null for a reply that is not a list
 * holding one */
function parseCompanies(text: string): Map<string, { name: string; industry: string }> | null {
  const v = json(text);
  if (!Array.isArray(v)) return null;
  const companies = new Map<string, { name: string; industry: string }>();
  for (const r of v) {
    if (!isRecord(r)) continue;
    const code = typeof r["公司代號"] === "string" ? r["公司代號"].trim() : "";
    if (!TW_CODE.test(code)) continue;
    const name = typeof r["公司簡稱"] === "string" ? r["公司簡稱"].trim() : "";
    companies.set(code, { name: name || code, industry: typeof r["產業別"] === "string" ? r["產業別"].trim() : "" });
  }
  return companies.size ? companies : null;
}

/** an industry's name: TWSE's, or its code when the table has none */
const industryName = (code: string): string => (Object.hasOwn(TW_INDUSTRIES, code) ? TW_INDUSTRIES[code]! : code);

/** the notes on what was left out of every sum: rows that are not listed companies with an industry, companies without a close, without a figure */
function leftOutNotes(o: { noIndustry: number; noClose: number; noFigure: number; date: string }): string[] {
  const notes: string[] = [];
  if (o.noIndustry > 0) {
    notes.push(o.noIndustry === 1
      ? "1 of TWSE's rows is not a listed company with an industry (an ETF or the like) and is left out"
      : `${thousands(o.noIndustry)} of TWSE's rows are not listed companies with an industry (ETFs and the like) and are left out`);
  }
  if (o.noClose > 0) {
    notes.push(o.noClose === 1
      ? `1 listed company has no close on ${o.date} and is left out`
      : `${thousands(o.noClose)} listed companies have no close on ${o.date} and are left out`);
  }
  if (o.noFigure > 0) {
    notes.push(o.noFigure === 1
      ? "1 listed company lacks a figure in TWSE's table and is left out"
      : `${thousands(o.noFigure)} listed companies lack a figure in TWSE's table and are left out`);
  }
  return notes;
}

/** a day of the read: both tables' rows (the shares in T86's order, the industries by code), what they are of, the total and the notes */
interface Read {
  asOf: string; stocks: FlowRow[]; sectors: FlowRow[]; of: number; missing: string[];
  total: NonNullable<FlowPart["total"]>; notes: string[]; sectorNotes: string[];
}

export function twFlows(deps: { http: CnHttp; day: () => Promise<DayTable | null>; clock?: () => number }): {
  sectors(): Promise<FlowPart | Refusal>;
  stocks(o: { sort: "in" | "out"; limit: number }): Promise<FlowPart | Refusal>;
} {
  const http = politeHosts(deps.http, TWSE_HOSTS, deps.clock ? { clock: deps.clock } : {});
  const now = deps.clock ?? Date.now;

  /** one table's body; null when it does not answer 200. One ask, and one more after a timeout or a network error, but of
   * www.twse.com.tw (T86), which is asked once */
  async function body(url: string): Promise<string | null> {
    try {
      const ask = () => http(url, { timeoutMs: TW_FLOWS_TIMEOUT_MS, maxBytes: BODY_LIMIT });
      const reply = await (new URL(url).hostname === T86_HOST ? ask() : retryOnce(ask));
      return reply.status === 200 ? new TextDecoder("utf-8").decode(reply.bytes) : null;
    } catch { return null; }
  }

  // ---- the kept reads -----------------------------------------------------------------------------------------------------------------
  let t86Kept: { date: string; rows: Shares[] } | null = null;
  let notOut: { date: string; at: number } | null = null;
  let companiesKept: { at: number; companies: Map<string, { name: string; industry: string }> } | null = null;
  let flight: Promise<Read | Refusal> | null = null;

  /** T86's rows for the day: kept for that date; a day not out yet refused, and refused again unasked for TW_NOT_OUT_KEEP_MS */
  async function t86For(date: string): Promise<Shares[] | Refusal> {
    if (t86Kept?.date === date) return t86Kept.rows;
    if (notOut?.date === date && now() - notOut.at < TW_NOT_OUT_KEEP_MS) return unpublished(date);
    const text = await body(twT86Url(date));
    const t86 = text === null ? null : parseT86(text);
    if (t86 === null) return unavailable();
    if (t86 === "unpublished" || t86.date !== date) {
      notOut = { date, at: now() };
      return unpublished(date);
    }
    t86Kept = { date, rows: t86.rows };
    return t86.rows;
  }
  /** the company list, kept at most TW_COMPANIES_KEEP_MS; null when it does not answer as one */
  async function companiesNow(): Promise<Map<string, { name: string; industry: string }> | null> {
    if (companiesKept && now() - companiesKept.at < TW_COMPANIES_KEEP_MS) return companiesKept.companies;
    const text = await body(TW_COMPANIES_URL);
    const companies = text === null ? null : parseCompanies(text);
    if (companies) companiesKept = { at: now(), companies };
    return companies;
  }

  /** the day's read, one at a time: asks made while one is out share it */
  const shared = (): Promise<Read | Refusal> => (flight ??= read().finally(() => { flight = null; }));

  async function read(): Promise<Read | Refusal> {
    let day: DayTable | null;
    try { day = await deps.day(); } catch { day = null; }
    if (!day) return unavailable();
    const shares = await t86For(day.date);
    if (isRefusal(shares)) return shares;
    const companies = await companiesNow();
    if (!companies) return unavailable();

    const closes = new Map(day.rows.map((r) => [r.code, r]));
    const stocks: Stock[] = [];
    let noIndustry = 0, noClose = 0, noFigure = 0;
    for (const r of shares) {
      const company = companies.get(r.code);
      if (!company || company.industry === "") { noIndustry++; continue; }
      const closed = closes.get(r.code);
      if (!closed || closed.close === null) { noClose++; continue; }
      if (r.net === null || r.foreign === null || r.trusts === null || r.dealers === null) { noFigure++; continue; }
      const close = closed.close;
      stocks.push({
        code: r.code, name: company.name, industry: company.industry, turnover: closed.tradeValue,
        net: r.net * close, foreign: r.foreign * close, trusts: r.trusts * close, dealers: r.dealers * close,
      });
    }
    if (!stocks.length) return unavailable();

    // the industries: every code of the company list, each a row of its companies read, or missing by name when none was
    const byIndustry = new Map<string, Stock[]>();
    for (const s of stocks) {
      const members = byIndustry.get(s.industry);
      if (members) members.push(s);
      else byIndustry.set(s.industry, [s]);
    }
    const industries = [...new Set([...companies.values()].map((c) => c.industry).filter((c) => c !== ""))].sort();
    const sectors: FlowRow[] = [];
    const missing: string[] = [];
    for (const code of industries) {
      const members = byIndustry.get(code);
      if (!members) { missing.push(industryName(code)); continue; }
      const sum = (pick: (s: Stock) => number): number => cents(members.reduce((t, s) => t + pick(s), 0));
      const traded = members.filter((s) => s.turnover !== null);
      sectors.push({
        id: code, name: industryName(code), turnover: traded.length ? traded.reduce((t, s) => t + s.turnover!, 0) : null,
        flows: { institutions: { "1d": sum((s) => s.net) } },
        parts: { foreign: sum((s) => s.foreign), trusts: sum((s) => s.trusts), dealers: sum((s) => s.dealers) },
      });
    }
    const unnamed = industries.filter((code) => !Object.hasOwn(TW_INDUSTRIES, code)).length;
    const sectorNotes = unnamed === 0 ? [] : [unnamed === 1
      ? "1 industry code is not in the market's table of TWSE's industries and is shown by its code"
      : `${thousands(unnamed)} industry codes are not in the market's table of TWSE's industries and are shown by their codes`];
    const total = { name: TOTAL_NAME, flows: { institutions: { "1d": cents(sectors.reduce((t, r) => t + r.flows.institutions!["1d"]!, 0)) } } };
    return {
      asOf: day.date, of: industries.length, missing, total, sectors, sectorNotes,
      notes: leftOutNotes({ noIndustry, noClose, noFigure, date: day.date }),
      stocks: stocks.map((s): FlowRow => ({
        id: s.code, name: s.name, turnover: s.turnover, flows: { institutions: { "1d": cents(s.net) } },
        parts: { foreign: cents(s.foreign), trusts: cents(s.trusts), dealers: cents(s.dealers) }, opens: { venue: TW_ID, symbol: s.code },
      })),
    };
  }

  return {
    /** the industries, each the sum over its listed companies; of every industry code the company list holds */
    async sectors() {
      const r = await shared();
      if (isRefusal(r)) return r;
      return { rows: r.sectors, asOf: r.asOf, of: r.of, missing: r.missing, total: r.total, notes: [...r.notes, ...r.sectorNotes] };
    },
    /** the listed companies by net, the largest first for `in` and the most negative for `out`, `limit` of them; a top-`limit` list has no
     * count to be read of */
    async stocks(o) {
      const r = await shared();
      if (isRefusal(r)) return r;
      const rows = sortRows(r.stocks, "institutions", "1d", o.sort).slice(0, o.limit);
      return { rows, asOf: r.asOf, of: null, missing: [], total: r.total, notes: r.notes };
    },
  };
}
