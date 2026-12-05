// face/client/js/render/flows.js — Markets › Flows on the page (spec 2026-12-05-market-flows §5.6; canvas FlowsCN, FlowsOthers): the tab's
// controls — Region, the single-choice pill the other tabs use, its popover listing the six markets; Unit, only where the region has two;
// Window, where the table carries more than one (a table of one window says it in its column); Sort, on a stock table — then, above the
// table, one line a measure saying what its number is, whose and as of when; the table in the measure's own columns (an estimate's figure
// with a bar left of the axis for an outflow and right of it for an inflow; Taiwan's net and its three groups; Korea's three investor types
// side by side; Taiwan's and the chains' total last); a partial read's line under it in the warning colour; the market's notes as they
// come. A read that failed with nothing kept is the tab's empty state, in the market's sentence. The view (host/flows-view.js) hands ids,
// figures already in their words and the market's own strings: every sentence here is the page's, worded per id, and so is the name of a
// row from a closed set (a US sector fund, a Korean investor type, a Stock Connect leg, a total); a share, an industry or a chain keeps
// the market's name.
import { esc, attrs, cls } from '../html.js';
import { icon } from '../icons.js';
import { seg } from './controls.js';
import { regionWord } from '../host/market-view.js';
import { t, th } from '../i18n/words.js';

// each measure's source by name, in the line that says what the measure is and in the partial line (never the measure's `source`, which
// reads "Eastmoney · delayed"): a provider's name, kept as it is in both languages
const SOURCES = { creations: 'State Street', estimate: 'Eastmoney', southbound: 'Eastmoney', institutions: 'TWSE', investors: 'Naver', supply: 'DefiLlama' }; // en-kept: the sources' names
const sourceOf = measure => (Object.hasOwn(SOURCES, measure) ? SOURCES[measure] : '');
// a Region option's word: the Region pill's own for the five share markets, the Crypto tab's for the chains
const regionLabel = id => (id === 'crypto' ? t('markets.tab.crypto') : regionWord(id));
const unitWords = () => ({ sector: t('flows.unit.sector'), stock: t('flows.unit.stock'), market: t('flows.unit.southbound') });
const windowWords = () => ({
  '1d': t('flows.window.d1'), '5d': t('flows.window.d5'), '7d': t('flows.window.d7'), '10d': t('flows.window.d10'), '20d': t('flows.window.d20'), '30d': t('flows.window.d30'),
});
const sortWords = () => ({ in: t('flows.sort.in'), out: t('flows.sort.out') });
const wordOf = (words, id) => (Object.hasOwn(words, id) ? words[id] : id);
// the rows of a closed set, which the page words itself by region and row id: the US sector funds (by ticker), Korea's investor types,
// Hong Kong's two Stock Connect legs; any other row (a share, an industry, a chain) keeps the market's name
function rowWords(region) {
  if (region === 'us') {
    return {
      XLK: t('flows.row.xlk'), XLF: t('flows.row.xlf'), XLV: t('flows.row.xlv'), XLY: t('flows.row.xly'), XLP: t('flows.row.xlp'), XLE: t('flows.row.xle'),
      XLI: t('flows.row.xli'), XLB: t('flows.row.xlb'), XLU: t('flows.row.xlu'), XLRE: t('flows.row.xlre'), XLC: t('flows.row.xlc'),
    };
  }
  if (region === 'kr') return { individuals: t('flows.row.individuals'), foreigners: t('flows.row.foreigners'), institutions: t('flows.row.institutions') };
  if (region === 'hk') return { 'southbound-sh': t('flows.row.southboundSh'), 'southbound-sz': t('flows.row.southboundSz') };
  return {};
}
// a total's name by the table's region (Taiwan's listed companies, the chains' dollar stablecoins), else the market's
const totalWords = () => ({ tw: t('flows.total.tw'), crypto: t('flows.total.crypto') });
const ownWord = (words, id) => (Object.hasOwn(words, id) ? words[id] : null);
const rowName = (row, view, total = false) => ownWord(total ? totalWords() : rowWords(view.region), total ? view.region : row.id) ?? row.name;
// Taiwan's three groups: columns a total never has
const GROUPS = new Set(['foreign', 'trusts', 'dealers']);

// ---- the controls

// the Region pill and, while open, its popover: each market a choice, the one on selected
function regionHtml(view, open) {
  const label = th('markets.filter.region');
  const opts = view.controls.regions.map(r => `<button type="button" role="option" class="mk-opt" data-action="flRegion"${attrs({ 'data-value': r.id })} aria-selected="${r.current}">` +
    `<span>${esc(regionLabel(r.id))}</span></button>`).join('');
  return `<div class="mk-filter"><button type="button" class="mk-pill" data-action="mkFilter" data-value="region" aria-expanded="${open}" aria-haspopup="listbox">` +
    `<span class="mk-pill-k">${label}</span><span class="mk-pill-v">${esc(regionLabel(view.region))}</span>${icon('chevDown', 14, 2)}</button>` + // words-order: a filter's name, then its value
    (open ? `<div class="mk-pop" role="listbox" aria-label="${label}">${opts}</div>` : '') + '</div>';
}
// Region, then Unit where the region has two, Window where the table carries more than one, Sort on a stock table
function controlsHtml(view, open) {
  const { units, windows, sorts } = view.controls;
  const unit = units.length > 1 ? seg(units.map(u => [wordOf(unitWords(), u.id), u.id]), view.unit, 'flUnit') : '';
  const span = windows.length > 1 ? seg(windows.map(w => [wordOf(windowWords(), w.id), w.id]), view.window, 'flWindow') : '';
  const sort = sorts.length > 1 ? seg(sorts.map(s => [wordOf(sortWords(), s.id), s.id]), view.sort, 'flSort') : '';
  return `<div class="fl-controls">${regionHtml(view, open === 'region')}${unit}${span}${sort}</div>`;
}

// ---- the lines above the table

// what a measure's number is, whose and as of when, in the page's words; the estimate beside the US funds' creations is the funds' own
// trading, a different measure from theirs
function lineWords(line, view) {
  const p = { source: sourceOf(line.measure), asOf: line.asOf };
  switch (line.measure) {
    case 'creations': return t('flows.line.creations', p);
    case 'estimate': return view.measure === 'creations' ? t('flows.line.estimateFund', p) : t('flows.line.estimate', p);
    case 'institutions': return t('flows.line.institutions', p);
    case 'investors': return t('flows.line.investors', p);
    case 'southbound': return t('flows.line.southbound', p);
    case 'supply': return t('flows.line.supply', p);
    default: return '';
  }
}

// ---- the table

// the first column's head, by what a row is: a sector (Taiwan's an industry), a share, a Stock Connect leg, a chain
function nameHead(view) {
  if (view.unit === 'stock') return t('flows.col.stock');
  if (view.unit === 'chain') return t('flows.col.chain');
  if (view.unit === 'market') return t('flows.col.leg');
  return view.region === 'tw' ? t('flows.col.industry') : t('flows.col.sector');
}
// a column's head: the estimate's figure (the bar's, and the US funds' last column) and its share say their window; Taiwan's net and its
// groups, a chain's amount, the southbound legs' figure say what they are; any other window's figure is that window
function headWords(c, view) {
  if (c.kind === 'name') return nameHead(view);
  if (c.id === 'change') return t('markets.head.change');
  if (c.id === 'share') return t('flows.col.share');
  if (c.id === 'amount') return t('flows.col.amount');
  if (c.id === 'foreign') return t('flows.col.foreign');
  if (c.id === 'trusts') return t('flows.col.trusts');
  if (c.id === 'dealers') return t('flows.col.dealers');
  const span = wordOf(windowWords(), c.window);
  if (c.measure === 'estimate' && (c.kind === 'bar' || view.measure !== 'estimate')) return t('flows.col.estimate', { window: span });
  if (c.measure === 'institutions') return t('flows.col.net');
  if (c.measure === 'southbound') return t('flows.col.netBuying');
  return span;
}

// a bar's fill, its width the figure's share of the table's largest
const fill = bar => `<span class="fl-fill" style="width:${Math.round(bar.width * 1000) / 10}%"></span>`;
// the estimate's bar: an outflow left of the axis, an inflow right of it; a figure not given, the axis alone
const barHtml = bar => `<span class="fl-bar" aria-hidden="true"><span class="fl-half fl-out">${bar?.side === 'out' ? fill(bar) : ''}</span>` +
  `<span class="fl-axis"></span><span class="fl-half fl-in">${bar?.side === 'in' ? fill(bar) : ''}</span></span>`;
// a figure's cell, set right in its tone; the bar's with its bar before it. A total's group columns (Taiwan's three groups, which a total
// never has) are left empty, not dashed: the dash says a figure is missing, and a total's window the market withholds is one
function cellHtml(row, c, total) {
  const cell = row.cells[c.id];
  if (total && GROUPS.has(c.id)) return '<td class="r"></td>';
  const text = esc(cell.text);
  if (c.kind === 'bar') return `<td class="${cls('r fl-c-bar', cell.tone)}"><span class="fl-barcell">${barHtml(row.bar)}<span class="fl-fig">${text}</span></span></td>`;
  return `<td class="${cls('r', cell.tone)}">${text}</td>`;
}
// a row's name (the page's for a closed set, else the market's): a share's or a fund's code under it where the row opens its page (an
// industry's, a leg's or a chain's id is no word), the market's sub, a sector's top share by the estimate; the name a key to the page
// where the row has one
function nameHtml(row, view, total) {
  const sub = words => (words ? `<span class="mk-sub">${esc(words)}</span>` : '');
  const inner = `<span class="mk-nm"><b>${esc(rowName(row, view, total))}</b>${sub(row.opens ? row.id : null)}${sub(row.sub)}${row.lead ? sub(t('flows.lead', { name: row.lead.name })) : ''}</span>`;
  return `<td class="mk-c-name">${row.opens
    ? `<button type="button" class="mk-name" data-action="openMarket" data-id="${esc(row.opens)}">${inner}</button>`
    : `<span class="mk-who">${inner}</span>`}</td>`;
}
const rowHtml = (row, view, total = false) => `<tr${total ? ' class="fl-total"' : ''}>${view.columns.map(c => (c.kind === 'name' ? nameHtml(row, view, total) : cellHtml(row, c, total))).join('')}</tr>`;
const card = table => `<section class="cardbox mk-tcard" aria-label="${th('markets.tab.flows')}"><div class="mk-wrap">${table}</div></section>`;
// Korea's three investor types: one figure each, side by side, under its name
function sideBySide(view) {
  const c = view.columns.find(x => x.kind !== 'name');
  const head = view.rows.map(r => `<th scope="col" class="r">${esc(rowName(r, view))}</th>`).join('');
  const cells = view.rows.map(r => `<td class="${cls('r', r.cells[c.id].tone)}">${esc(r.cells[c.id].text)}</td>`).join('');
  return card(`<table class="mk-t fl-t fl-side"><thead><tr>${head}</tr></thead><tbody><tr>${cells}</tr></tbody></table>`);
}
function tableHtml(view) {
  if (view.measure === 'investors') return sideBySide(view);
  const head = view.columns.map(c => `<th scope="col" class="${cls(c.kind === 'name' ? 'mk-c-name' : 'r', c.kind === 'bar' && 'fl-c-bar')}">${esc(headWords(c, view))}</th>`).join('');
  const body = view.rows.map(r => rowHtml(r, view)).join('') + (view.total ? rowHtml(view.total, view, true) : '');
  return card(`<table class="mk-t fl-t"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`);
}

// ---- the tab

const note = words => `<p class="fl-note">${esc(words)}</p>`;
// the partial line: how many rows were read of how many, and whose source did not answer for the rest
function partialHtml(p) {
  if (!p) return '';
  return `<p class="fl-partial">${esc(t('flows.partial', { rows: p.rows, of: p.of, source: sourceOf(p.measure), missing: p.of - p.rows }))}</p>`;
}

/** Markets › Flows' body for its view (host/flows-view.js flowsViewOf) and the Markets popover open (`open`, the store's
 *  `markets.open`): the controls, then the lines, a failure's sentence over the table kept, As of the last read for a table re-served,
 *  the table (or No rows), the partial line and the market's notes — or, before a table, Loading or the failure's sentence alone. */
export function flowsHtml(view, open = null) {
  const controls = controlsHtml(view, open);
  if (view.empty === 'loading' || view.empty === 'failed') {
    const words = view.empty === 'failed' ? (view.message || t('flows.failed')) : t('common.loading');
    return `${controls}<p class="mk-empty">${esc(words)}</p>`;
  }
  const lines = view.lines.map(l => `<p class="fl-line">${esc(lineWords(l, view))}</p>`).join('');
  const failure = view.message ? note(view.message) : '';
  const stale = view.stale ? note(t('markets.asOfLast')) : '';
  const body = view.empty === 'none' ? `<p class="mk-empty">${esc(t('flows.none'))}</p>` : tableHtml(view);
  return `${controls}<div class="fl-read">${lines}${failure}${stale}${body}${partialHtml(view.partial)}${view.notes.map(note).join('')}</div>`;
}
