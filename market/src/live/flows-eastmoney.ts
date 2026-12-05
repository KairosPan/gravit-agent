/** Eastmoney's flow tables for the flows read (flows.ts), each one ask through the one `eastmoney()` client and its hosts: China A's 31
 * level-one industries (one ulist naming their boards) and its shares, Hong Kong's main-board shares (one clist each, sorted by the window's
 * field, always STOCK_ROWS rows: the flows source sorts them again, a row without the figure last, and cuts the table to the ask's limit),
 * the US sector funds' estimate (one ulist) and Stock Connect's two southbound legs (one report of the data centre). The figure of the
 * first four is Eastmoney's main net inflow, an estimate from order sizes; southbound is the legs' net buying as the data centre gives it from
 * the exchanges. A table answers a `FlowPart`, its rows in the source's order (the flows source sorts them), its `asOf` the date of the
 * quotes' own time in the market's zone, never the day of the read; the funds' estimate answers a map by ticker with its own `asOf` (New
 * York's date), for the US table's second measure. A figure the source wrote as "-" or left out is null, never 0. A client's refusal passes through unchanged; a reply with nothing
 * to draw is refused in the same words. */
import { isRefusal, type Refusal } from "../core/errors.ts";
import { no } from "../refuse.ts";
import { CHINA_ID } from "./china.ts";
import { eastmoney, emFlowListUrl, emFlowSecidsUrl, emUnavailable, type EmFlowRow } from "./eastmoney.ts";
import { FLOW_WINDOWS, type FlowFigures, type FlowPart, type FlowRow, type FlowWindow } from "./flows.ts";
import { HK_ID } from "./hongkong.ts";

/** China A's 31 level-one industries (申万一级) and their Eastmoney boards, each found once among the 496 industry boards on 2026-12-05.
 * Eastmoney's board list mixes three levels with no level filter; a fixed table is one ask instead of five pages. */
export const CN_LEVEL_ONE: readonly { name: string; code: string }[] = [
  { name: "农林牧渔", code: "BK0433" }, { name: "基础化工", code: "BK1206" }, { name: "钢铁", code: "BK0479" }, { name: "有色金属", code: "BK0478" },
  { name: "电子", code: "BK1201" }, { name: "家用电器", code: "BK0456" }, { name: "食品饮料", code: "BK0438" }, { name: "纺织服饰", code: "BK0436" },
  { name: "轻工制造", code: "BK1212" }, { name: "医药生物", code: "BK1216" }, { name: "公用事业", code: "BK0427" }, { name: "交通运输", code: "BK1210" },
  { name: "房地产", code: "BK1202" }, { name: "商贸零售", code: "BK1213" }, { name: "社会服务", code: "BK1214" }, { name: "综合", code: "BK1217" },
  { name: "建筑材料", code: "BK1208" }, { name: "建筑装饰", code: "BK1209" }, { name: "电力设备", code: "BK1200" }, { name: "国防军工", code: "BK1204" },
  { name: "计算机", code: "BK1207" }, { name: "传媒", code: "BK0486" }, { name: "通信", code: "BK1215" }, { name: "银行", code: "BK1283" },
  { name: "非银金融", code: "BK1203" }, { name: "汽车", code: "BK1211" }, { name: "机械设备", code: "BK1205" }, { name: "煤炭", code: "BK0437" },
  { name: "石油石化", code: "BK0464" }, { name: "环保", code: "BK0728" }, { name: "美容护理", code: "BK1035" },
];

/** Eastmoney's market id for a board (`90.BK0433`) and for a NYSE Arca fund (`107.XLK`) */
const BOARD_MARKET = "90";
const US_FUND_MARKET = "107";
/** China A's shares: Shenzhen's main board, ChiNext, Shanghai's main board, STAR and Beijing */
const CN_FS = "m:0+t:6,m:0+t:80,m:1+t:2,m:1+t:23,m:0+t:81+s:2048";
/** Hong Kong's main board */
const HK_FS = "m:128+t:3";
const CN_ZONE = "Asia/Shanghai";
const HK_ZONE = "Asia/Hong_Kong";
const US_ZONE = "America/New_York";
/** the field a stock list is sorted by for each window */
const FIELD: Partial<Record<FlowWindow, "f62" | "f164" | "f174">> = { "1d": "f62", "5d": "f164", "10d": "f174" };
/** the rows a stock list asks, whatever the table's limit (at most 100): one ask a window and sort, kept for every limit; where Eastmoney's
 * ascending sort puts a share it left blank is not known, so the rows are sorted again before they are cut */
export const STOCK_ROWS = 100;

/** the data centre's Stock Connect report (`RPT_MUTUAL_QUOTA`), as AKShare's `stock_hsgt_fund_flow_summary_em` asks it */
const SOUTHBOUND_URL = "https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_MUTUAL_QUOTA"
  + "&columns=TRADE_DATE,MUTUAL_TYPE,BOARD_TYPE,MUTUAL_TYPE_NAME,FUNDS_DIRECTION,INDEX_CODE,INDEX_NAME,BOARD_CODE"
  + "&quoteColumns=status~07~BOARD_CODE,dayNetAmtIn~07~BOARD_CODE,dayAmtRemain~07~BOARD_CODE,dayAmtThreshold~07~BOARD_CODE,f104~07~BOARD_CODE,"
  + "f105~07~BOARD_CODE,f106~07~BOARD_CODE,f3~03~INDEX_CODE~INDEX_f3,netBuyAmt~07~BOARD_CODE"
  + "&quoteType=0&pageNumber=1&pageSize=200&sortTypes=1&sortColumns=MUTUAL_TYPE&source=WEB&client=WEB";
const SOUTHBOUND = "南向";
/** the two southbound legs by the report's `MUTUAL_TYPE` (港股通(沪), 港股通(深)); the northbound rows are not drawn */
const LEGS: readonly { type: string; id: string; name: string }[] = [
  { type: "002", id: "southbound-sh", name: "Southbound · Shanghai" },
  { type: "004", id: "southbound-sz", name: "Southbound · Shenzhen" },
];
/** `netBuyAmt` is in ten-thousands of Hong Kong dollars (2026-12-04's two legs agree with HKEX's own daily figures to the cent) */
const NET_BUY_UNIT = 10_000;

/** what the tables need of the Eastmoney client */
export type EastmoneyFlowsClient = Pick<ReturnType<typeof eastmoney>, "flows" | "centre">;
export interface UsEstimate { main: number | null; share: number | null; changePct: number | null; turnover: number | null }

const dates = new Map<string, Intl.DateTimeFormat>();
/** a moment's date (`YYYY-MM-DD`) in a zone */
function dateIn(zone: string, ms: number): string {
  let f = dates.get(zone);
  if (!f) { f = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }); dates.set(zone, f); }
  const p: Record<string, string> = {};
  for (const x of f.formatToParts(ms)) p[x.type] = x.value;
  return `${p.year}-${p.month}-${p.day}`;
}
/** the date of the latest quote time among the rows, in the market's zone; null when no row carries one */
function asOfIn(zone: string, rows: readonly EmFlowRow[]): string | null {
  let latest = Number.NEGATIVE_INFINITY;
  for (const r of rows) {
    const t = r.at === undefined ? Number.NaN : Date.parse(r.at);
    if (Number.isFinite(t) && t > latest) latest = t;
  }
  return Number.isFinite(latest) ? dateIn(zone, latest) : null;
}
/** a row's estimate at the windows its table carries, and its share of turnover */
function estimate(r: EmFlowRow, windows: readonly FlowWindow[]): FlowFigures {
  const by: Partial<Record<FlowWindow, number | null>> = { "1d": r.main, "5d": r.main5, "10d": r.main10 };
  const figures: FlowFigures = {};
  for (const w of windows) figures[w] = by[w] ?? null;
  figures.ofTurnover = r.mainShare;
  return figures;
}
/** the data centre's numbers come as JSON numbers; anything else (null, "-") is none */
const finite = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function eastmoneyFlows(deps: { eastmoney: EastmoneyFlowsClient }): {
  cnSectors(): Promise<FlowPart | Refusal>;
  cnStocks(o: { window: FlowWindow; sort: "in" | "out" }): Promise<FlowPart | Refusal>;
  hkStocks(o: { window: FlowWindow; sort: "in" | "out" }): Promise<FlowPart | Refusal>;
  usEstimates(tickers: readonly string[]): Promise<{ estimates: Map<string, UsEstimate>; asOf: string } | Refusal>;
  southbound(): Promise<FlowPart | Refusal>;
} {
  const em = deps.eastmoney;

  /** a share list sorted by the window's field, the largest first for `in` and the smallest for `out`, STOCK_ROWS rows; each row opens its
   * market's page. A top list has no count to be read of: `of` is null. When no row has the window's figure, a note says so. */
  async function stocks(table: "cn/stock" | "hk/stock", o: { window: FlowWindow; sort: "in" | "out" }): Promise<FlowPart | Refusal> {
    const m = table === "cn/stock"
      ? { fs: CN_FS, zone: CN_ZONE, venue: CHINA_ID, code: /^\d{6}$/ }
      : { fs: HK_FS, zone: HK_ZONE, venue: HK_ID, code: /^\d{5}$/ };
    const windows = FLOW_WINDOWS[table] ?? [];
    const fid = FIELD[o.window];
    if (!windows.includes(o.window) || fid === undefined) {
      const name = table.replace("/", " ");
      return no("E_MARKET_BAD_REQUEST", { message: windows.length === 1 ? `the ${name} table's one window is ${windows[0]}` : `the ${name} table's windows are ${windows.join(", ")}` });
    }
    const got = await em.flows(emFlowListUrl(m.fs, { fid, asc: o.sort === "out", pz: STOCK_ROWS }));
    if (isRefusal(got)) return got;
    const asOf = asOfIn(m.zone, got);
    if (asOf === null) return emUnavailable();
    const rows = got.map((r): FlowRow => ({
      id: r.code, name: r.name, changePct: r.changePct, turnover: r.turnover, flows: { estimate: estimate(r, windows) },
      ...(m.code.test(r.code) ? { opens: { venue: m.venue, symbol: r.code } } : {}),
    }));
    const given = rows.some((r) => typeof r.flows.estimate?.[o.window] === "number");
    return { rows, asOf, of: null, missing: [], ...(given ? {} : { notes: [`Eastmoney gave no ${o.window} figure for any of these shares`] }) };
  }

  return {
    /** the 31 boards in one ask; a board the answer lacks is missing, by name; each row named from the table, its lead the board's */
    async cnSectors() {
      const windows = FLOW_WINDOWS["cn/sector"] ?? [];
      const got = await em.flows(emFlowSecidsUrl(CN_LEVEL_ONE.map((b) => `${BOARD_MARKET}.${b.code}`)));
      if (isRefusal(got)) return got;
      const byCode = new Map(got.map((r) => [r.code, r]));
      const read: EmFlowRow[] = [];
      const rows: FlowRow[] = [];
      const missing: string[] = [];
      for (const b of CN_LEVEL_ONE) {
        const r = byCode.get(b.code);
        if (!r) { missing.push(b.name); continue; }
        read.push(r);
        rows.push({
          id: b.code, name: b.name, changePct: r.changePct, turnover: r.turnover, flows: { estimate: estimate(r, windows) },
          ...(r.leadName !== undefined && r.leadCode !== undefined ? { lead: { id: r.leadCode, name: r.leadName } } : {}),
        });
      }
      const asOf = asOfIn(CN_ZONE, read);
      if (asOf === null) return emUnavailable();
      return { rows, asOf, of: CN_LEVEL_ONE.length, missing };
    },
    cnStocks: (o) => stocks("cn/stock", o),
    hkStocks: (o) => stocks("hk/stock", o),
    /** the funds in one ask: each asked fund the answer has, its estimate today, that as a share of its turnover, its change and turnover;
     * `asOf` the New York date of the latest quote time among those funds' rows, the estimate's own date (the US table's other measure has
     * its own). None of the asked funds, or none with a time, is refused. */
    async usEstimates(tickers) {
      const got = await em.flows(emFlowSecidsUrl(tickers.map((t) => `${US_FUND_MARKET}.${t}`)));
      if (isRefusal(got)) return got;
      const byCode = new Map(got.map((r) => [r.code, r]));
      const read: EmFlowRow[] = [];
      const estimates = new Map<string, UsEstimate>();
      for (const t of tickers) {
        const r = byCode.get(t);
        if (!r) continue;
        read.push(r);
        estimates.set(t, { main: r.main, share: r.mainShare, changePct: r.changePct, turnover: r.turnover });
      }
      const asOf = asOfIn(US_ZONE, read);
      if (estimates.size === 0 || asOf === null) return emUnavailable();
      return { estimates, asOf };
    },
    /** the two southbound legs, in Hong Kong dollars to the cent; a leg the answer lacks is missing, by name; `asOf` is the trade date */
    async southbound() {
      const got = await em.centre(SOUTHBOUND_URL);
      if (isRefusal(got)) return got;
      const rows: FlowRow[] = [];
      const missing: string[] = [];
      let asOf: string | null = null;
      for (const leg of LEGS) {
        const r = got.find((x) => x.FUNDS_DIRECTION === SOUTHBOUND && x.MUTUAL_TYPE === leg.type);
        const day = typeof r?.TRADE_DATE === "string" ? /^\d{4}-\d{2}-\d{2}/.exec(r.TRADE_DATE)?.[0] : undefined;
        if (!r || day === undefined) { missing.push(leg.name); continue; }
        const net = finite(r.netBuyAmt);
        rows.push({ id: leg.id, name: leg.name, flows: { southbound: { "1d": net === null ? null : Math.round(net * NET_BUY_UNIT * 100) / 100 } } });
        if (asOf === null || day > asOf) asOf = day;
      }
      if (asOf === null) return emUnavailable();
      return { rows, asOf, of: LEGS.length, missing };
    },
  };
}
