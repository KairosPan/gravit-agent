// face/client/js/host/flows-view.js — Markets › Flows' pure view (spec 2026-12-05-market-flows §5.6): the tab's four choices (Region,
// Unit, Window, Sort) made valid and the query they ask; a figure in its currency's words; and the table on screen as the page draws it —
// the controls, one line per measure (whose, as of when), the columns each measure has, the rows with their figures worded, the estimate's
// bar and the market page a row opens, the total, a partial read, the empty states. It hands the page ids and values: every sentence about
// them is the page's (render/flows.js, its words in en.js and zh.js); the market's notes and a refusal's sentence are the market's own,
// printed as they come. A table read for other choices is never drawn under these. No DOM.
import { FLOW_REGIONS, FLOW_SORTS, flowUnitsOf, flowWindowsOf, isStockTable } from '../wire/flows.js';
import { localIdOf } from '../wire/local.js';
import { isSaid, sayOf } from '../i18n/words.js';

/** The tab's choices on entering it: US, its sectors, their first window, the largest inflow first. */
export const FLOWS_FIRST = Object.freeze({ region: 'us', unit: 'sector', window: '1d', sort: 'in' });

const MINUS = '−';   // the minus sign, U+2212
const NONE = '—';    // no figure: the em dash, U+2014
// each currency's mark, before the figure
const MARKS = { USD: '$', CNY: '¥', HKD: 'HK$', TWD: 'NT$', KRW: '₩' };
// the venue of the US stocks line (a US share's or fund's page, `stock:<TICKER>`), and a ticker as that line keys it
const US_STOCKS = 'cboe';
const TICKER = /^[A-Z][A-Z0-9.]{0,9}$/;
// Taiwan's three institutional groups, each its own column after the net
const PARTS = ['foreign', 'trusts', 'dealers'];

const isRecord = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const own = (o, k) => (isRecord(o) && typeof k === 'string' && Object.hasOwn(o, k) ? o[k] : undefined);
const finite = v => typeof v === 'number' && Number.isFinite(v);
const text = v => (typeof v === 'string' && v.trim() !== '' ? v : null);

/** The tab's choices made valid: a region the market does not read is US with its first unit, window and sort; a unit the region does not
 *  have is its first; a window the table does not carry is its first; a sort is `out` on a stock table alone. */
export function flowsChoiceOf(flows) {
  const f = isRecord(flows) ? flows : {};
  if (!FLOW_REGIONS.includes(f.region)) return { ...FLOWS_FIRST };
  const units = flowUnitsOf(f.region);
  const unit = units.includes(f.unit) ? f.unit : units[0];
  const windows = flowWindowsOf(f.region, unit);
  return { region: f.region, unit, window: windows.includes(f.window) ? f.window : windows[0], sort: isStockTable(f.region, unit) && f.sort === 'out' ? 'out' : 'in' };
}
/** The flows read's query for the tab's choices (`region=cn&unit=stock&window=5d&sort=out`): each named, the market's default limit. */
export function flowsQueryOf(flows) {
  const c = flowsChoiceOf(flows);
  return `region=${c.region}&unit=${c.unit}&window=${c.window}&sort=${c.sort}`;
}

// a size's figure: billions to two places (grouped), millions and thousands whole, less the whole number; a figure that rounds up into the
// next size is said in it (999.6M is 1.00B). Rounded in whole hundredths, so 20.935B is 20.94B and not the float's 20.93B.
function sized(abs) {
  if (abs >= 1e9 || Math.round(abs / 1e6) >= 1000) {
    return `${(Math.round(abs / 1e7) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}B`;
  }
  if (abs >= 1e6 || Math.round(abs / 1e3) >= 1000) return `${Math.round(abs / 1e6)}M`;
  if (abs >= 1e3 || Math.round(abs) >= 1000) return `${Math.round(abs / 1e3)}K`;
  return String(Math.round(abs));
}
/** A figure in its currency, as the canvas draws it: its sign (+, the minus sign, none for nothing), the currency's mark ($, ¥, HK$, NT$, ₩),
 *  then billions to two places, millions or thousands whole (−¥20.94B, +¥996M); no figure is the em dash. `signed: false` for an amount
 *  that is no move (what is in circulation): no plus. */
export function moneyWord(value, currency, { signed = true } = {}) {
  if (!finite(value)) return NONE;
  const figure = sized(Math.abs(value));
  const sign = figure === '0' ? '' : value < 0 ? MINUS : signed && value > 0 ? '+' : '';
  return `${sign}${own(MARKS, currency) ?? ''}${figure}`;
}
/** A percent to two places with its sign (+4.05%, −3.72%, 0.00%); no figure is the em dash. */
export function pctWord(value) {
  if (!finite(value)) return NONE;
  const hundredths = Math.round(Math.abs(value) * 100);
  return `${hundredths === 0 ? '' : value < 0 ? MINUS : '+'}${(hundredths / 100).toFixed(2)}%`;
}
const toneOf = v => (!finite(v) ? 'flat' : v > 0 ? 'up' : v < 0 ? 'down' : 'flat');

// a figure's column: its measure at a window (`kind` money, or `bar` for the estimate the rows are in order of)
const at = (measure, window, kind = 'money') => ({ id: `${measure}.${window}`, kind, measure, window });
const NAME = { id: 'name', kind: 'name' };
const CHANGE = { id: 'change', kind: 'pct' };
/** A table's columns, by the measure that orders it (§5.6): the US funds' creations at each window, then the estimate; an estimate table's
 *  figure with its bar at the window asked, its share of turnover, the other windows; Taiwan's net, then the three groups; a chain's amount
 *  in circulation, then each window; Korea's investor types and Hong Kong's two legs, their one figure. The first is the row's name. */
function columnsOf(table) {
  const first = table.measures[0].id;
  const w = table.window;
  if (first === 'creations') return [NAME, CHANGE, ...table.windows.map(x => at('creations', x)), at('estimate', '1d')];
  if (first === 'estimate') {
    return [NAME, CHANGE, at('estimate', w, 'bar'), { id: 'share', kind: 'pct', measure: 'estimate' }, ...table.windows.filter(x => x !== w).map(x => at('estimate', x))];
  }
  if (first === 'institutions') return [NAME, at('institutions', w), ...PARTS.map(id => ({ id, kind: 'money' }))];
  if (first === 'supply') return [NAME, { id: 'amount', kind: 'amount' }, ...table.windows.map(x => at('supply', x))];
  return [NAME, at(first, w)];
}
// a row's figure in a column; none is null
function valueOf(row, c) {
  if (c.id === 'change') return row.changePct ?? null;
  if (c.id === 'share') return own(row.flows, c.measure)?.ofTurnover ?? null;
  if (c.id === 'amount') return row.amount ?? null;
  if (PARTS.includes(c.id)) return own(row.parts, c.id) ?? null;
  return own(own(row.flows, c.measure), c.window) ?? null;
}
// a row's cells by column id: each figure as it is (`value`), in its words (`text`) and its colour (`tone`: up, down, flat; an amount none)
function cellsOf(row, columns, currency) {
  const cells = {};
  for (const c of columns) {
    if (c.kind === 'name') continue;
    const value = valueOf(row, c);
    cells[c.id] = c.kind === 'pct' ? { value, text: pctWord(value), tone: toneOf(value) }
      : c.kind === 'amount' ? { value, text: moneyWord(value, currency, { signed: false }), tone: null }
      : { value, text: moneyWord(value, currency), tone: toneOf(value) };
  }
  return cells;
}
/** The page a row opens here, by the face's ids: an A share's, a Hong Kong, Korean or Taiwanese share's (`cn:600519`, `hk:02318`,
 *  `tw:2330`), a US share's or fund's on the US stocks line (`stock:XLK`); null where the face has no page for the venue or the symbol is
 *  not of its shape. */
function marketIdOf(opens) {
  if (!opens) return null;
  if (opens.venue === US_STOCKS) return TICKER.test(opens.symbol) ? `stock:${opens.symbol}` : null;
  return localIdOf(opens.venue, opens.symbol);
}

/** The tab as the page draws it, for its choices (the store's `markets.flows`):
 *  - region, unit, window, sort: the choices made valid; currency, measure: the table's currency and the measure that orders it (null
 *    before a table is read).
 *  - controls: `{ regions, units, windows, sorts }`, each `{ id, current }` — the six regions; the units where the region has two; the
 *    table's windows; In and Out on a stock table alone.
 *  - lines: one a measure, `{ measure, source, asOf }` (and `lag` where the market gives one): the page words what it is per id.
 *  - columns: `{ id, kind, measure?, window? }`, kind one of name, pct, money, bar (the estimate with its bar), amount (no sign).
 *  - rows: `{ id, name, sub, lead, opens, cells, bar }` in the market's order — `cells` by column id `{ value, text, tone }`; `bar` on an
 *    estimate table, `{ side: 'in' | 'out', width }` with the table's largest figure at width 1, null for none or nothing; `opens` the
 *    face's id of the market page the row opens, else null. total: the same of Taiwan's or crypto's total (id `total`), else null.
 *  - partial: `{ rows, of, measure, source, missing }` when fewer rows were read than there are, else null.
 *  - notes: the market's sentences, as they are; stale: the proxy re-serving its last read (the market not answering).
 *  - empty: null under a table; 'none' for an answer with no rows; 'failed' for a read that failed with nothing kept; else 'loading'.
 *  - message: the sentence of the read's last failure (the market's, else the page's own), over a table kept or alone; else null. */
export function flowsViewOf(flows) {
  const choice = flowsChoiceOf(flows);
  const slot = own(own(flows, 'read'), flowsQueryOf(choice));
  const data = own(slot, 'data');
  const table = isRecord(data) && Array.isArray(data.measures) && data.measures.length > 0 && Array.isArray(data.rows) ? data : null;
  const units = flowUnitsOf(choice.region);
  const controls = {
    regions: FLOW_REGIONS.map(id => ({ id, current: id === choice.region })),
    units: units.length > 1 ? units.map(id => ({ id, current: id === choice.unit })) : [],
    windows: flowWindowsOf(choice.region, choice.unit).map(id => ({ id, current: id === choice.window })),
    sorts: isStockTable(choice.region, choice.unit) ? FLOW_SORTS.map(id => ({ id, current: id === choice.sort })) : [],
  };
  const message = isSaid(slot?.message) ? sayOf(slot.message) : text(slot?.message);
  if (!table) {
    return {
      ...choice, currency: null, measure: null, controls, lines: [], columns: [], rows: [], total: null, partial: null, notes: [], stale: false,
      empty: slot?.status === 'error' ? 'failed' : 'loading', message,
    };
  }
  const first = table.measures[0];
  const columns = columnsOf(table);
  const barColumn = columns.find(c => c.kind === 'bar');
  const widest = barColumn ? Math.max(0, ...table.rows.map(r => Math.abs(valueOf(r, barColumn) ?? 0))) : 0;
  const barOf = row => {
    const v = barColumn ? valueOf(row, barColumn) : null;
    return finite(v) && v !== 0 && widest > 0 ? { side: v > 0 ? 'in' : 'out', width: Math.round(Math.abs(v) / widest * 1000) / 1000 } : null;
  };
  const rows = table.rows.map(r => ({
    id: r.id, name: r.name, sub: r.sub ?? null, lead: r.lead ?? null, opens: marketIdOf(r.opens), cells: cellsOf(r, columns, table.currency), bar: barOf(r),
  }));
  const total = isRecord(table.total)
    ? { id: 'total', name: table.total.name, sub: null, lead: null, opens: null, cells: cellsOf({ ...table.total, parts: null }, columns, table.currency), bar: null }
    : null;
  const read = table.read ?? {};
  return {
    ...choice, currency: table.currency, measure: first.id, controls,
    lines: table.measures.map(m => ({ measure: m.id, source: m.source, asOf: m.asOf, ...(m.lag ? { lag: m.lag } : {}) })),
    columns, rows, total,
    partial: finite(read.of) && finite(read.rows) && read.of > read.rows
      ? { rows: read.rows, of: read.of, measure: first.id, source: first.source, missing: Array.isArray(read.missing) ? read.missing : [] } : null,
    notes: Array.isArray(table.notes) ? table.notes : [], stale: table.stale === true,
    empty: rows.length ? null : 'none', message,
  };
}
