/** FLOWS' ONE SOURCE, behind GET /api/flows and market_flows: the five source modules (flows-eastmoney, flows-us, flows-tw, flows-kr,
 * flows-crypto) made into one table an ask, one region's in that region's own measure. A table's rows are sorted by its first measure at the
 * asked window (sortRows: the largest inflow first, or the largest outflow), but Korea's investor types and Hong Kong's two southbound legs
 * keep their own order (they are not rankings); each measure carries its fixed sentence (FLOW_METHOD), its source (FLOW_SOURCE) and its own
 * date; `read` and `total` are the part's, and so are its notes, which follow any sentence of this source's unchanged. The US table has two
 * measures: State Street's creations, which sort it, and Eastmoney's estimate beside them, which the table does without, saying so, when it
 * is not read.
 *
 * Each part is kept in memory with the regions' keeper (cnKeeper: a flight shared per key, a refusal never kept): Eastmoney's tables 60 s in
 * their market's session (China A's; Hong Kong's for its shares and southbound; New York's for the funds' estimate) and until the next open
 * outside it, at most 6 h; State Street's files SSGA_KEEP_MS (SSGA_PARTIAL_KEEP_MS, an hour, when some fund was not read);
 * Naver's 60 s in Korea's session, 30 minutes outside; DefiLlama's 30 minutes. Taiwan's two reads are kept in its own module, by the day
 * table's date. A stock table is kept by its window, sort and limit; any other table is one kept part, ordered as asked when the table is
 * made, but Korea's and the southbound legs in the part's own order, answering sort "in" whatever was asked. An ask waits FLOWS_WAIT_MS
 * at most: a part not in by then is said and lands in the keep for the next ask. A refusal is the part's, unchanged, but Eastmoney's bare
 * "not answering" names what cannot be read; a refusal's venue is the source's word, never a venue id. */
import { isRefusal, type Refusal } from "../core/errors.ts";
import { no } from "../refuse.ts";
import { cnKeeper } from "./china.ts";
import { EASTMONEY_NAME, emUnavailable } from "./eastmoney.ts";
import type { cryptoFlows } from "./flows-crypto.ts";
import type { eastmoneyFlows, UsEstimate } from "./flows-eastmoney.ts";
import type { krFlows } from "./flows-kr.ts";
import type { twFlows } from "./flows-tw.ts";
import { US_SECTOR_FUNDS, type FundCreations, type usCreations } from "./flows-us.ts";
import {
  FLOW_CURRENCY, FLOW_METHOD, FLOW_SOURCE, FLOW_WINDOWS, flowAsk, sortRows,
  type FlowAsk, type FlowMeasure, type FlowMeasureId, type FlowPart, type FlowRow, type FlowsSource, type FlowTable, type FlowWindow,
} from "./flows.ts";
import { rankTtlMs } from "./local.ts";
import { CN_HOURS, SESSIONS, type SessionHours } from "./local-session.ts";
import { US_STOCKS_ID } from "./public-stocks.ts";

/** the longest an ask of the flows read waits for its parts */
export const FLOWS_WAIT_MS = 12_000;
const MINUTE = 60_000, HOUR = 3_600_000;
/** Eastmoney's tables in their market's session, and the most they are kept outside it */
const EM_LIVE_MS = MINUTE, EM_MOST_MS = 6 * HOUR;
/** State Street's files, a day behind: kept 6 h. A read that missed a fund is kept an hour: soon enough that one hiccup does not hide the
 * fund until the afternoon, seldom enough that a fund failing every time does not have all eleven files asked again every few minutes from
 * the operator's shared address (a 429 pauses the host, and the US table then refuses) */
export const SSGA_KEEP_MS = 6 * HOUR, SSGA_PARTIAL_KEEP_MS = 60 * MINUTE;
const NAVER_LIVE_MS = MINUTE, NAVER_OUT_MS = 30 * MINUTE;
const LLAMA_KEEP_MS = 30 * MINUTE;
const ESTIMATE_NOT_READ = "Eastmoney's estimate was not read";
const US_WHAT = "US sector flows";
const STILL_READING = "State Street's files are still being read: ask again in a moment";

type Funds = Awaited<ReturnType<ReturnType<typeof usCreations>["funds"]>>;
type Estimates = { estimates: Map<string, UsEstimate>; asOf: string };
/** every table there is but the US one, which has two parts */
type OneTable = "cn/sector" | "cn/stock" | "hk/stock" | "hk/market" | "tw/sector" | "tw/stock" | "kr/market" | "crypto/chain";
interface Table {
  /** the measure, which orders the rows; whose it is (a refusal's venue) and what cannot be read when it does not answer */
  measure: FlowMeasureId; by: string; what: string;
  /** how long a part read at `at` is kept; none: not kept here */
  keep?: (at: number) => number;
  /** a share list, kept by its window, sort and limit */
  stock?: true;
  /** the part's order is the table's: not a ranking */
  ordered?: true;
  read(ask: FlowAsk, window: FlowWindow): Promise<FlowPart | Refusal>;
}

const LATE = Symbol("late");
/** one wait for an ask's parts: each part raced against the same deadline; stop() lets the timer go */
function deadline(ms: number): { by<T>(p: Promise<T>): Promise<T | typeof LATE>; stop(): void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<typeof LATE>((go) => { timer = setTimeout(() => go(LATE), ms); });
  return { by: (p) => Promise.race([p, late]), stop: () => clearTimeout(timer) };
}

const notAnswering = (by: string, what: string): Refusal => no("E_VENUE_UNREACHABLE", { venue: by, message: `${by} is not answering: ${what} cannot be read now` });
const notInTime = (by: string): Refusal => no("E_VENUE_UNREACHABLE", { venue: by, message: `${by} did not answer in time: ask again in a moment` });
const measureOf = (id: FlowMeasureId, asOf: string): FlowMeasure => ({ id, method: FLOW_METHOD[id], source: FLOW_SOURCE[id], asOf });
/** a share of the whole, in percent to four places (never -0) */
const percent = (share: number): number => Math.round(share * 1_000_000) / 10_000 + 0;

/** the table: the ask's region, unit and window, its sort (`sort`: "in" for a table in its part's own order, which is not a ranking), the
 * region's currency, the measures and rows given, `read` and `total` from the part, and the notes this source adds before the part's own */
function tableOf(ask: FlowAsk, window: FlowWindow, sort: FlowAsk["sort"], measures: FlowMeasure[], rows: FlowRow[], part: Pick<FlowPart, "of" | "missing" | "total" | "notes">, added: string[]): FlowTable {
  return {
    region: ask.region, unit: ask.unit, currency: FLOW_CURRENCY[ask.region], window, windows: [...(FLOW_WINDOWS[`${ask.region}/${ask.unit}`] ?? [])],
    sort, measures, rows, ...(part.total ? { total: part.total } : {}),
    read: { rows: rows.length, of: part.of, ...(part.missing.length ? { missing: [...part.missing] } : {}) },
    notes: [...added, ...(part.notes ?? [])],
  };
}

/** one fund's row: its creations by window and the window's share of its assets; Eastmoney's estimate, day change and turnover when the
 * estimate was read (a fund it lacks, null); it opens the fund's page on the US stocks line */
function usRow(fund: { ticker: string; name: string }, c: FundCreations, estimates: Map<string, UsEstimate> | null, window: FlowWindow): FlowRow {
  const sum = ({ "1d": c.d1, "5d": c.d5, "20d": c.d20 } as Partial<Record<FlowWindow, number | null>>)[window] ?? null;
  const e = estimates?.get(fund.ticker);
  return {
    id: fund.ticker, name: fund.name,
    ...(estimates ? { changePct: e?.changePct ?? null, turnover: e?.turnover ?? null } : {}),
    flows: {
      creations: { "1d": c.d1, "5d": c.d5, "20d": c.d20, ofAssets: sum === null || !(c.assets > 0) ? null : percent(sum / c.assets) },
      ...(estimates ? { estimate: { "1d": e?.main ?? null, ofTurnover: e?.share ?? null } } : {}),
    },
    opens: { venue: US_STOCKS_ID, symbol: fund.ticker },
  };
}

export function flowsSource(deps: {
  eastmoney: ReturnType<typeof eastmoneyFlows>;
  us: ReturnType<typeof usCreations>;
  tw: ReturnType<typeof twFlows>;
  kr: ReturnType<typeof krFlows>;
  crypto: ReturnType<typeof cryptoFlows>;
  clock?: () => number;
  waitMs?: number;
}): FlowsSource {
  const now = deps.clock ?? Date.now;
  const waitMs = deps.waitMs ?? FLOWS_WAIT_MS;
  const em = deps.eastmoney;
  /** an Eastmoney table's keep: a minute in its market's session, else until the next open, at most EM_MOST_MS */
  const sessionKeep = (hours: SessionHours) => (at: number): number => Math.min(rankTtlMs(hours, at, EM_LIVE_MS), EM_MOST_MS);
  const A_SHARES = "A-share flows", HONG_KONG = "Hong Kong's flows", TAIWAN = "Taiwan's flows";
  const tables: Record<OneTable, Table> = {
    "cn/sector": { measure: "estimate", by: EASTMONEY_NAME, what: A_SHARES, keep: sessionKeep(CN_HOURS), read: () => em.cnSectors() },
    "cn/stock": { measure: "estimate", by: EASTMONEY_NAME, what: A_SHARES, keep: sessionKeep(CN_HOURS), stock: true, read: (a, window) => em.cnStocks({ window, sort: a.sort, limit: a.limit }) },
    "hk/stock": { measure: "estimate", by: EASTMONEY_NAME, what: HONG_KONG, keep: sessionKeep(SESSIONS.hk), stock: true, read: (a, window) => em.hkStocks({ window, sort: a.sort, limit: a.limit }) },
    "hk/market": { measure: "southbound", by: EASTMONEY_NAME, what: HONG_KONG, keep: sessionKeep(SESSIONS.hk), ordered: true, read: () => em.southbound() },
    "tw/sector": { measure: "institutions", by: FLOW_SOURCE.institutions, what: TAIWAN, read: () => deps.tw.sectors() },
    "tw/stock": { measure: "institutions", by: FLOW_SOURCE.institutions, what: TAIWAN, stock: true, read: (a) => deps.tw.stocks({ sort: a.sort, limit: a.limit }) },
    "kr/market": {
      measure: "investors", by: FLOW_SOURCE.investors, what: "Korea's flows", ordered: true, read: () => deps.kr.market(),
      keep: (at) => Math.min(rankTtlMs(SESSIONS.kr, at, NAVER_LIVE_MS), NAVER_OUT_MS),
    },
    "crypto/chain": { measure: "supply", by: FLOW_SOURCE.supply, what: "stablecoin supply", keep: () => LLAMA_KEEP_MS, read: () => deps.crypto.chains() },
  };

  // the keeps: a key is a table's name, and a stock table's window, sort and limit after it
  const parts = cnKeeper<FlowPart>(now, (key, at) => tables[key.split("|")[0] as OneTable].keep!(at));
  const funds: ReturnType<typeof cnKeeper<Funds>> = cnKeeper<Funds>(now, (key) => (funds.kept.get(key)?.answer.missing.length ? SSGA_PARTIAL_KEEP_MS : SSGA_KEEP_MS));
  const estimates = cnKeeper<Estimates>(now, (_, at) => sessionKeep(SESSIONS.us)(at));
  const isPart = (v: FlowPart | Refusal): v is FlowPart => !isRefusal(v);
  const someFund = (v: Funds | Refusal): v is Funds => !isRefusal(v) && v.got.size > 0;
  const isEstimates = (v: Estimates | Refusal): v is Estimates => !isRefusal(v);
  const bareEastmoney = emUnavailable().message;
  /** a part's refusal as the table's: Eastmoney's bare words name what cannot be read; any other is passed on unchanged */
  const worded = (r: Refusal, t: Table): Refusal =>
    (r.venue === EASTMONEY_NAME && r.message === bareEastmoney ? notAnswering(EASTMONEY_NAME, t.what) : r);

  /** a table of one measure from one part: kept (or not) as its table says, waited for at most waitMs */
  async function oneMeasureTable(name: OneTable, ask: FlowAsk, window: FlowWindow): Promise<FlowTable | Refusal> {
    const t = tables[name];
    const read = (): Promise<FlowPart | Refusal> => Promise.resolve().then(() => t.read(ask, window)).catch(() => notAnswering(t.by, t.what));
    const key = t.stock ? `${name}|${window}|${ask.sort}|${ask.limit}` : name;
    const wait = deadline(waitMs);
    let got: FlowPart | Refusal | typeof LATE;
    try { got = await wait.by(t.keep ? parts.ask(key, read, isPart) : read()); } finally { wait.stop(); }
    if (got === LATE) return notInTime(t.by);
    if (isRefusal(got)) return worded(got, t);
    // a table in its part's own order (not a ranking) keeps the part's rows and answers sort "in" whatever was asked
    const rows = t.ordered ? got.rows : sortRows(got.rows, t.measure, window, ask.sort);
    return tableOf(ask, window, t.ordered ? "in" : ask.sort, [measureOf(t.measure, got.asOf)], rows, got, []);
  }

  /** the eleven funds: their creations, which the table cannot do without, and Eastmoney's estimate beside them, which it can */
  async function usSectorTable(ask: FlowAsk, window: FlowWindow): Promise<FlowTable | Refusal> {
    const by = FLOW_SOURCE.creations;
    const tickers = US_SECTOR_FUNDS.map((f) => f.ticker);
    const readFunds = (): Promise<Funds> => Promise.resolve().then(() => deps.us.funds()).catch(() => ({ got: new Map<string, FundCreations>(), missing: tickers }));
    const readEstimates = (): Promise<Estimates | Refusal> => Promise.resolve().then(() => em.usEstimates(tickers)).catch(() => emUnavailable());
    const wait = deadline(waitMs);
    let read: [Funds | Refusal | typeof LATE, Estimates | Refusal | typeof LATE];
    try {
      read = await Promise.all([wait.by(funds.ask("us/creations", readFunds, someFund)), wait.by(estimates.ask("us/estimate", readEstimates, isEstimates))]);
    } finally { wait.stop(); }
    const [c, e] = read;
    if (c === LATE) return no("E_VENUE_UNREACHABLE", { venue: by, message: STILL_READING });
    if (!someFund(c)) return notAnswering(by, US_WHAT);
    const estimate = e === LATE || isRefusal(e) ? null : e;
    const asOf = [...c.got.values()].reduce((latest, f) => (f.asOf > latest ? f.asOf : latest), "");
    const rows: FlowRow[] = [];
    const older: string[] = [];
    for (const fund of US_SECTOR_FUNDS) {
      const got = c.got.get(fund.ticker);
      if (!got) continue;
      if (got.asOf !== asOf) older.push(`State Street's file for ${fund.name} is as of ${got.asOf}`);
      rows.push(usRow(fund, got, estimate?.estimates ?? null, window));
    }
    const missing = c.missing.map((t) => US_SECTOR_FUNDS.find((f) => f.ticker === t)?.name ?? t);
    const measures = [measureOf("creations", asOf), ...(estimate ? [measureOf("estimate", estimate.asOf)] : [])];
    return tableOf(ask, window, ask.sort, measures, sortRows(rows, "creations", window, ask.sort), { of: US_SECTOR_FUNDS.length, missing }, [...(estimate ? [] : [ESTIMATE_NOT_READ]), ...older]);
  }

  return {
    /** one table: the ask checked again (a unit the region does not have, a window its table does not carry, refused in words), its window
     * the table's first when it named none */
    async table(asked) {
      const ask = flowAsk(asked);
      if (isRefusal(ask)) return ask;
      const name = `${ask.region}/${ask.unit}` as const;
      const window = ask.window ?? FLOW_WINDOWS[name]![0]!;
      return name === "us/sector" ? usSectorTable(ask, window) : oneMeasureTable(name as OneTable, ask, window);
    },
  };
}
