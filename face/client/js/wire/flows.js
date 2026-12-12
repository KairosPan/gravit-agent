// The market's flows read (spec 2026-12-05-market-flows §5.1, §5.2) as the shapes Markets › Flows draws: the regions, each region's units
// and each table's windows (the market's own lists, market/src/live/flows.ts: wire-flows.test.js reads both), and one table as
// /data/market/flows passes /api/flows on (`{ ok: true, value: FlowTable }`), checked field by field — a measure or a window this face does
// not know is dropped, not drawn; a figure a source did not give is null, never 0. Pure: no DOM, no fetch; no word of the page's.
import { number } from './market-model.js';

/** The regions, in the order the Region pill lists them. */
export const FLOW_REGIONS = ['us', 'cn', 'hk', 'tw', 'kr', 'crypto'];
/** Each region's units, the default first. */
export const FLOW_UNITS = { us: ['sector'], cn: ['sector', 'stock'], hk: ['stock', 'market'], tw: ['sector', 'stock'], kr: ['market'], crypto: ['chain'] };
/** Each table's windows (`<region>/<unit>`), the default first. */
export const FLOW_WINDOWS = {
  'us/sector': ['1d', '5d', '20d'],
  'cn/sector': ['1d', '5d', '10d'], 'cn/stock': ['1d', '5d', '10d'],
  'hk/stock': ['1d'], 'hk/market': ['1d'],
  'tw/sector': ['1d'], 'tw/stock': ['1d'],
  'kr/market': ['1d'],
  'crypto/chain': ['1d', '7d', '30d'],
};
/** The measures a table is in. */
export const FLOW_MEASURES = ['creations', 'estimate', 'institutions', 'investors', 'southbound', 'supply'];
/** Every window any table carries, shortest first. */
export const FLOW_WINDOW_IDS = ['1d', '5d', '7d', '10d', '20d', '30d'];
/** The sorts a stock table is asked in: the largest inflow first, or the largest outflow. */
export const FLOW_SORTS = ['in', 'out'];
const CURRENCIES = ['USD', 'CNY', 'HKD', 'TWD', 'KRW'];

const isRecord = v => !!v && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : '');
const text = v => (typeof v === 'string' && v.trim() !== '' ? v : null);
const own = (o, k) => (isRecord(o) && Object.hasOwn(o, k) ? o[k] : undefined);

/** A region's units, the default first; none for a region the market does not read. @param {unknown} region */
export const flowUnitsOf = region => (typeof region === 'string' && Object.hasOwn(FLOW_UNITS, region) ? FLOW_UNITS[region] : []);
/** A table's windows, the default first; none for a unit the region does not have. */
export const flowWindowsOf = (region, unit) => (flowUnitsOf(region).includes(unit) ? FLOW_WINDOWS[`${region}/${unit}`] ?? [] : []);
/** Whether a region's unit is a list of shares: a ranking the market cuts at a count, asked in or out (the one table with a sort). */
export const isStockTable = (region, unit) => unit === 'stock' && flowUnitsOf(region).includes(unit);

// one measure's figures for a row: each window this face knows, as the market gave it (a figure that is no number none), and the two shares
function figuresOf(f) {
  if (!isRecord(f)) return null;
  const figures = {};
  for (const w of FLOW_WINDOW_IDS) if (Object.hasOwn(f, w)) figures[w] = number(f[w]);
  figures.ofTurnover = number(f.ofTurnover);
  figures.ofAssets = number(f.ofAssets);
  return figures;
}
// a row's figures by measure: the measures this face knows
function flowsByMeasure(f) {
  const flows = {};
  for (const id of FLOW_MEASURES) {
    const figures = figuresOf(own(f, id));
    if (figures) flows[id] = figures;
  }
  return flows;
}
const partsOf = p => (isRecord(p) ? { foreign: number(p.foreign), trusts: number(p.trusts), dealers: number(p.dealers) } : null);
const leadOf = l => (isRecord(l) && text(l.id) && text(l.name) ? { id: l.id, name: l.name } : null);
const opensOf = o => (isRecord(o) && text(o.venue) && text(o.symbol) ? { venue: o.venue, symbol: o.symbol } : null);
function rowOf(r) {
  if (!isRecord(r) || !text(r.id)) return null;
  return {
    id: r.id, name: str(r.name) || r.id, sub: text(r.sub), changePct: number(r.changePct), turnover: number(r.turnover), amount: number(r.amount),
    flows: flowsByMeasure(r.flows), parts: partsOf(r.parts), lead: leadOf(r.lead), opens: opensOf(r.opens),
  };
}
const measureOf = m => (isRecord(m) && FLOW_MEASURES.includes(m.id)
  ? { id: m.id, method: str(m.method), source: str(m.source), asOf: str(m.asOf), ...(text(m.lag) ? { lag: m.lag } : {}) } : null);

/** /data/market/flows's answer as the table the tab draws, `{ ok: true, table }`; else `{ ok: false, message }`, the market's sentence when
 *  it refused (`refusal.message`, else its `error` words), null for a body of any other shape. The table: its region, unit and currency;
 *  the window its rows are in order of and the windows it carries (those this face knows); its sort (`in` for a market's table, Korea's
 *  investor types and Hong Kong's two legs, which is no ranking, whatever it says); its measures, first the one that orders it; its rows in the market's order, each with its figures by measure and window,
 *  Taiwan's `parts`, a sector's `lead`, a chain's `amount` in circulation and the market page it `opens` (`{ venue, symbol }`); `total`
 *  (Taiwan's, crypto's) or null; `read` (`of` null: a list with no count); the market's `notes`, as they are; and `stale` for an answer
 *  the proxy re-served as kept. @param {unknown} body */
export function flowsOf(body) {
  if (!isRecord(body)) return { ok: false, message: null };
  if (body.ok !== true) return { ok: false, message: text(own(body.refusal, 'message')) ?? text(body.error) };
  const v = body.value;
  if (!isRecord(v)) return { ok: false, message: null };
  const region = v.region, unit = v.unit;
  const carried = flowWindowsOf(region, unit);
  const windows = Array.isArray(v.windows) ? v.windows.filter(w => FLOW_WINDOW_IDS.includes(w)) : [];
  const measures = Array.isArray(v.measures) ? v.measures.map(measureOf).filter(Boolean) : [];
  if (!carried.length || !CURRENCIES.includes(v.currency) || !windows.includes(v.window) || !measures.length || !Array.isArray(v.rows)) {
    return { ok: false, message: null };
  }
  const read = isRecord(v.read) ? v.read : {};
  const rows = v.rows.map(rowOf).filter(Boolean);
  const total = isRecord(v.total) ? { name: str(v.total.name), amount: number(v.total.amount), flows: flowsByMeasure(v.total.flows) } : null;
  return {
    ok: true,
    table: {
      region, unit, currency: v.currency, window: v.window, windows,
      // Korea's investor types and Hong Kong's two legs keep the market's order: no ranking, whatever their sort says
      sort: unit !== 'market' && v.sort === 'out' ? 'out' : 'in',
      measures, rows, total,
      read: {
        rows: number(read.rows) ?? rows.length, of: number(read.of),
        missing: Array.isArray(read.missing) ? read.missing.filter(m => typeof m === 'string' && m !== '') : [],
      },
      notes: Array.isArray(v.notes) ? v.notes.filter(n => typeof n === 'string' && n.trim() !== '') : [],
      stale: body.stale === true,
    },
  };
}
