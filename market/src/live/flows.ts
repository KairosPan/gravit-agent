/** FLOWS: where money moved, each region in its own measure. The shared types of `GET /api/flows`'s one table, the tables there are (a
 * region's units, each table's windows, its currency), each measure's fixed sentence and source, the checking of an ask and the sort the
 * rows are drawn in. Nothing here asks a host; the source modules (`flows-*.ts`) build on it. Nothing is summed, ranked or converted
 * across regions: one answer is one region's table. */
import type { Refusal } from "../core/errors.ts";
import { no } from "../refuse.ts";

export const FLOW_REGIONS = ["us", "cn", "hk", "tw", "kr", "crypto"] as const;
export type FlowRegion = (typeof FLOW_REGIONS)[number];
export type FlowUnit = "sector" | "stock" | "market" | "chain";
export type FlowMeasureId = "creations" | "estimate" | "institutions" | "investors" | "southbound" | "supply";
export type FlowWindow = "1d" | "5d" | "7d" | "10d" | "20d" | "30d";

export interface FlowMeasure { id: FlowMeasureId; method: string; source: string; asOf: string; lag?: string }
/** one measure's figures for a row: money in the table's currency by window, a source's missing figure `null` (never 0); the two shares
 * are in percent */
export type FlowFigures = Partial<Record<FlowWindow, number | null>> & { ofTurnover?: number | null; ofAssets?: number | null };
export interface FlowRow {
  id: string; name: string; sub?: string; changePct?: number | null; turnover?: number | null;
  /** what is there now, where the measure is a change in a stock of something: a chain's dollar stablecoins in circulation */
  amount?: number | null;
  flows: Partial<Record<FlowMeasureId, FlowFigures>>;
  parts?: { foreign: number; trusts: number; dealers: number };
  lead?: { id: string; name: string }; opens?: { venue: string; symbol: string };
}
export interface FlowTable {
  region: FlowRegion; unit: FlowUnit; currency: "USD" | "CNY" | "HKD" | "TWD" | "KRW";
  window: FlowWindow; windows: FlowWindow[];
  /** the order the rows are in; for a table that is not a ranking (`kr/market`, `hk/market`) always "in", and it means nothing */
  sort: "in" | "out";
  measures: FlowMeasure[]; rows: FlowRow[]; total?: { name: string; amount?: number | null; flows: FlowRow["flows"] };
  read: { rows: number; of: number | null; missing?: string[] }; notes: string[];
}
/** a checked ask; no `window` when the ask named none (the table's first is read) */
export interface FlowAsk { region: FlowRegion; unit: FlowUnit; window?: FlowWindow; sort: "in" | "out"; limit: number }
/** what one source module hands the source: a table's rows before they are sorted and worded */
export interface FlowPart { rows: FlowRow[]; asOf: string; of: number | null; missing: string[]; total?: FlowTable["total"]; notes?: string[] }
export interface FlowsSource { table(ask: FlowAsk): Promise<FlowTable | Refusal> }

/** each region's units, the default first */
export const FLOW_UNITS: Record<FlowRegion, readonly FlowUnit[]> = {
  us: ["sector"], cn: ["sector", "stock"], hk: ["stock", "market"], tw: ["sector", "stock"], kr: ["market"], crypto: ["chain"],
};

/** each table's windows, the default first; a unit a region does not have has no table and no entry */
export const FLOW_WINDOWS: Partial<Record<`${FlowRegion}/${FlowUnit}`, readonly FlowWindow[]>> = {
  "us/sector": ["1d", "5d", "20d"],
  "cn/sector": ["1d", "5d", "10d"], "cn/stock": ["1d", "5d", "10d"],
  "hk/stock": ["1d"], "hk/market": ["1d"],
  "tw/sector": ["1d"], "tw/stock": ["1d"],
  "kr/market": ["1d"],
  "crypto/chain": ["1d", "7d", "30d"],
};

/** the currency a region's money is in, every unit of it */
export const FLOW_CURRENCY: Record<FlowRegion, FlowTable["currency"]> = { us: "USD", cn: "CNY", hk: "HKD", tw: "TWD", kr: "KRW", crypto: "USD" };

/** each measure's one fixed sentence, the market's words (the design's §5.2): gravit restates it, the page has its own words per id */
export const FLOW_METHOD: Record<FlowMeasureId, string> = {
  estimate: "Main net inflow: Eastmoney's estimate from order sizes (large and extra-large orders, buys less sells). An estimate, not money counted in or out; other vendors' figures differ.",
  creations: "Creations less redemptions: the change in the fund's shares outstanding times its NAV, from the issuer's daily file, a day behind.",
  institutions: "Net buying by the three institutional groups (foreign investors, investment trusts, dealers): TWSE's daily table of shares for each stock, valued at its close and summed by TWSE's industry code. The sum is this market's own.",
  investors: "Net buying by investor type for the whole KOSPI, as Naver gives it from the exchange. The three do not sum to zero: other entities are not in Naver's answer.",
  southbound: "Net buying of Hong Kong shares from the mainland through Stock Connect, by leg, as Eastmoney's data centre gives it from the exchanges.",
  supply: "Dollar stablecoins in circulation on the chain and their change, each token counted at one dollar: money parked on a chain, not buying of any coin.",
};

/** whose figure each measure is, as the answer names it */
export const FLOW_SOURCE: Record<FlowMeasureId, string> = {
  estimate: "Eastmoney · delayed", creations: "State Street", institutions: "TWSE", investors: "Naver", southbound: "Eastmoney", supply: "DefiLlama",
};

const LIMIT_DEFAULT = 30;
const LIMIT_MOST = 100;

/** a query value as asked, whatever was handed in read as text (as `historyAsk` reads its own): an empty one is not named */
const named = (v: unknown): string | undefined => {
  const t = String(v ?? "").trim();
  return t ? t : undefined;
};
const either = (xs: readonly string[]): string => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} or ${xs[xs.length - 1]}`);

/** checks an ask of the flows read (a query's values, or a tool's arguments) and fills what it left out: the region's first unit, sort
 * `in`, 30 rows. `limit` counts for a stock table alone, cut to 100 and refused when it is not a whole number of rows; any other table is
 * every row there is, so its limit is not checked and is answered as 30 whatever was asked */
export function flowAsk(q: { region?: string | undefined; unit?: string | undefined; window?: string | undefined; sort?: string | undefined; limit?: string | number | undefined }): FlowAsk | Refusal {
  const region = named(q.region);
  if (region === undefined) return no("E_MARKET_BAD_REQUEST", { message: `flows are read for one region: ${FLOW_REGIONS.join(", ")}` });
  if (!(FLOW_REGIONS as readonly string[]).includes(region)) return no("E_MARKET_BAD_REQUEST", { message: `a region is one of ${FLOW_REGIONS.join(", ")}` });
  const r = region as FlowRegion;
  const units = FLOW_UNITS[r];
  const unit = named(q.unit) ?? units[0]!;
  if (!(units as readonly string[]).includes(unit)) return no("E_MARKET_BAD_REQUEST", { message: `flows in ${r} are by ${either(units)}` });
  const u = unit as FlowUnit;
  const windows = FLOW_WINDOWS[`${r}/${u}`] ?? [];
  const window = named(q.window);
  if (window !== undefined && !(windows as readonly string[]).includes(window)) {
    return no("E_MARKET_BAD_REQUEST", { message: windows.length === 1 ? `the ${r} ${u} table's one window is ${windows[0]}` : `the ${r} ${u} table's windows are ${windows.join(", ")}` });
  }
  const sort = named(q.sort) ?? "in";
  if (sort !== "in" && sort !== "out") return no("E_MARKET_BAD_REQUEST", { message: "flows are sorted in (the largest inflow first) or out (the largest outflow first)" });
  const l = typeof q.limit === "number" ? q.limit : named(q.limit);
  let limit = LIMIT_DEFAULT;
  if (u === "stock" && l !== undefined) {
    const n = typeof l === "number" ? l : /^\d+$/.test(l) ? Number(l) : Number.NaN;
    if (!(Number.isInteger(n) && n >= 1)) return no("E_MARKET_BAD_REQUEST", { message: `a limit is a whole number of rows, 1 or more; at most ${LIMIT_MOST} are read` });
    limit = Math.min(n, LIMIT_MOST);
  }
  return { region: r, unit: u, ...(window !== undefined ? { window: window as FlowWindow } : {}), sort, limit };
}

/** the rows in the order a table draws them: by one measure at one window, the largest inflow first (`in`) or the largest outflow first
 * (`out`); a row without that figure last either way; equal figures keep their order. A new array; the rows are not changed. */
export function sortRows(rows: FlowRow[], measure: FlowMeasureId, window: FlowWindow, sort: "in" | "out"): FlowRow[] {
  const at = (row: FlowRow): number | null => {
    const v = row.flows[measure]?.[window];
    return typeof v === "number" && Number.isFinite(v) ? v : null;
  };
  return [...rows].sort((a, b) => {
    const x = at(a), y = at(b);
    if (x === null || y === null) return x === null ? (y === null ? 0 : 1) : -1;
    return sort === "in" ? y - x : x - y;
  });
}
