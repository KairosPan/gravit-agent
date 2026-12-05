// face/client/js/render/event-table.js — an event analog view drawn as its table (spec 2026-11-12 §4.2): under a task's report
// line in Messages and at the top of the task's page. One card: the head (the title, the counts, every figure against the
// market), the present case first, then each group in the view's order with its rows; under the card, always, the caveats.
// A measured row carries its labelled chips and its link to the market page at its event; an unmeasured one is muted, with the
// market's words as they came. Every text from the view is escaped and masked as a worker's words. A view still being read
// is one line, a failed read its words, a view the face no longer keeps one line saying so and nothing else. A version 2
// view (event analog redesign §4.5) says its base and benchmark in the head and has a chip per horizon; a group's median
// over fewer cases than the group's measured count says that count after it; its row adds its
// price, its split with the split record's link and that record's own badge, a listing day, a day 0 after the first bar, the
// sessions day 0 skipped, no volume check (never on a listing day), an open far under its price among its flags and, for a
// case with no benchmark price to compare with, its raw chips said to be raw.
// A view with deals (event analogs for deals) counts its deals in the head (one deal by its text); a group draws a deal's
// rows of one day as a block (with several deals its number, the deal and the stage its lines share, else its stage or the
// deal; its date, its badge, a note its lines share, then a line per side, each with its own stage when the block has none),
// then its loose rows; a side that no longer trades is a dashed line saying so; a group with several rows of one deal says
// why it has no median; the present case with the other side of its deal names both symbols, a block per anchor; the
// caveats are the deals'. A view of today's kind draws as it did.
import { esc, cls } from '../html.js';
import { t, th, thn, sayOf } from '../i18n/words.js';
import { maskExcerpt } from '../mask.js';
import { eventTableOf, pct, toneOf } from '../host/event-table.js';

// a text from the view: masked, then escaped
const text = v => esc(maskExcerpt(v ?? ''));

export const TIMING = {
  pre: () => th('analog.timing.pre'),
  open: () => th('analog.timing.open'),
  post: () => th('analog.timing.post'),
  closed: () => th('analog.timing.closed'),
};
const FLAG = {
  quiet: () => th('analog.row.quiet'),
  elsewhere: () => th('analog.row.elsewhere'),
  openFarUnderPrice: () => th('analog.flag.openFarUnderPrice'),
};

export const chip = ({ label, text: value, tone }) =>
  `<span class="${cls('et-chip', tone)}"><span class="et-chip-label">${esc(label)}</span>${esc(value)}</span>`;

// the badge: verified with its source; without a source, unverified; with one not verified, its date unverified
const badge = (verified, sourced) => (verified ? `<span class="et-badge ok">${th('analog.row.verified')}</span>`
  : `<span class="et-badge warn">${sourced ? th('analog.row.dateUnverified') : th('analog.row.unverified')}</span>`);

// a version 2 row's price and its split: the factor, the split record's link (http(s) alone) and the record's own badge
function pricedHtml(row) {
  if (row.price === null && row.split === null) return '';
  const price = row.price !== null ? `<span class="et-price">${th('analog.row.price', { price: row.price })}</span>` : '';
  const sp = row.split;
  const split = sp === null ? '' : `<span class="et-split">${th('analog.row.split', { factor: sp.factor })}</span>` +
    (sp.source !== null ? `<a class="et-src" href="${esc(sp.source)}" target="_blank" rel="noopener noreferrer">${th('analog.row.splitSource')}</a>` : '') +
    (sp.verified ? `<span class="et-badge ok">${th('analog.row.verified')}</span>` : `<span class="et-badge warn">${th('analog.row.unverified')}</span>`);
  return `<div class="et-priced">${price}${split}</div>`;
}

// the parts of a row's top line after its date: how its day 0 was counted, sessions skipped, a listing day, a day 0 after
// the first bar, no volume check
const dayFlags = (row, shifted) =>
  (shifted ? `<span class="et-shift">${th('analog.row.shifted', { date: row.day0.slice(5) })}</span>` : '') +
  (row.skipped > 0 ? `<span class="et-flag">${thn('analog.row.skipped', row.skipped)}</span>` : '') +
  (row.listed ? `<span class="et-flag">${th('analog.row.listed')}</span>` : '') +
  (row.afterFirstBar ? `<span class="et-flag">${th('analog.row.afterFirstBar')}</span>` : '') +
  (row.noVolume ? `<span class="et-flag">${th('analog.row.noVolume')}</span>` : '');

// a row's body and links: its chips (or the market's words; for a side that no longer trades, the page's own words) and its
// source and market links
function bodyHtml(row) {
  const flags = row.flags.filter(f => Object.hasOwn(FLAG, f)).map(f => `<span class="et-flag">${FLAG[f]()}</span>`).join('');
  const raw = row.raw !== null ? `<span class="et-flag">${th('analog.row.raw', { symbol: row.raw })}</span>` : '';
  const body = row.measured ? `<div class="et-chips">${raw}${row.chips.map(chip).join('')}${flags}</div>`
    : `<div class="et-words">${row.gone ? th('analog.row.gone') : text(row.words)}</div>`;
  const links = (row.source !== null ? `<a class="et-src" href="${esc(row.source)}" target="_blank" rel="noopener noreferrer">${th('analog.row.source')}</a>` : '') +
    (row.href !== null ? `<a class="et-market" href="${esc(row.href)}">${th('analog.row.market')}</a>` : '');
  return `${body}${links ? `<div class="et-links">${links}</div>` : ''}`;
}

function rowHtml(row) {
  const timing = Object.hasOwn(TIMING, row.timing ?? '') ? `<span class="et-timing">${TIMING[row.timing]()}</span>` : '';
  const top = `<div class="et-row-top"><span class="et-label">${text(row.label)}</span>` +
    (row.date ? `<span class="et-date">${esc(row.date)}</span>` : '') + timing + dayFlags(row, row.shifted) + `${badge(row.verified, row.source !== null)}</div>`;
  const note = pricedHtml(row) + (row.note ? `<div class="et-note">${text(row.note)}</div>` : '');
  return `<div class="${cls('et-row', !row.measured && 'unmeasured')}">${top}${note}${bodyHtml(row)}</div>`;
}

// a line of a block: a row without its own date, timing and badge — its symbol, its stage when the block's lines share none,
// its label unless it is the block's head, its day 0 when it is not the block's (two sides of a deal can have different first
// sessions), its flags, its price, its own note, its body
function lineHtml(row, block) {
  const own = row.day0 !== null && row.day0 !== block.day0;
  const stage = block.stage === null && row.stage ? `<span class="et-stage">${text(row.stage)}</span>` : '';
  const top = `<div class="et-row-top">${row.symbol ? `<span class="et-symbol">${text(row.symbol)}</span>` : ''}${stage}` +
    (row.label !== block.head ? `<span class="et-label">${text(row.label)}</span>` : '') + `${dayFlags(row, own)}</div>`;
  const note = pricedHtml(row) + (row.note ? `<div class="et-note">${text(row.note)}</div>` : '');
  return `<div class="${cls('et-line', !row.measured && 'unmeasured')}">${top}${note}${bodyHtml(row)}</div>`;
}

// a block: its head (when the view has several deals its number, the deal and the stage its lines share; else its stage or
// the deal; then its date and timing, how its day 0 was counted, its badge), the note its lines share, then a line per row.
// Its badge: verified when every line is; else unverified when no line has a source, its date unverified when one has
function blockHtml(block) {
  const timing = Object.hasOwn(TIMING, block.timing ?? '') ? `<span class="et-timing">${TIMING[block.timing]()}</span>` : '';
  const named = block.n !== null
    ? `<span class="et-n">${esc(block.n)}</span><span class="et-label">${text(block.deal ?? block.head)}</span>` +
      (block.stage !== null ? `<span class="et-stage">${text(block.stage)}</span>` : '')
    : `<span class="et-label">${text(block.head)}</span>`;
  const head = `<div class="et-block-head">${named}` + (block.date ? `<span class="et-date">${esc(block.date)}</span>` : '') + timing +
    (block.shifted ? `<span class="et-shift">${th('analog.row.shifted', { date: block.day0.slice(5) })}</span>` : '') +
    `${badge(block.verified, block.lines.some(r => r.source !== null))}</div>`;
  const note = block.note ? `<div class="et-note">${text(block.note)}</div>` : '';
  return `<div class="et-block">${head}${note}${block.lines.map(r => lineHtml(r, block)).join('')}</div>`;
}

// a group: its head (its name and counts), its medians, the few-cases line or, when two of its rows are one deal's measured,
// the line that says so; its deals' blocks, then its loose rows. Folded (`foldId`, Messages) it is a closed disclosure whose
// summary holds the head and that line, kept open across a render by its id (app.js); else drawn open
function groupHtml(group, foldId) {
  const name = group.name === null ? th('analog.table.ungrouped') : text(group.name);
  const heading = `<span class="et-group-name">${name}</span><span class="et-group-count">${thn('analog.table.group', group.count, { measured: group.measured })}</span>`;
  const s = group.summary;
  // version 2's medians come labelled, at its first and last horizon, one over fewer cases than the group's with their
  // count after it; version 1's at day 0 and 60
  const over = m => (Number.isInteger(m.n) ? ` (${t('analog.table.medianOver', { n: m.n })})` : '');
  const medians = s === null ? null : Array.isArray(s) ? s.map(m => chip({ label: m.label, text: pct(m.value) + over(m), tone: toneOf(m.value) })).join('')
    : chip({ label: t('analog.chip.day0'), text: pct(s.x0), tone: toneOf(s.x0) }) + chip({ label: t('analog.chip.d60'), text: pct(s.x60), tone: toneOf(s.x60) });
  const summary = group.dependent === true ? `<div class="et-few">${th('analog.table.dependent')}</div>`
    : medians !== null ? `<div class="et-median"><span class="et-median-label">${th('analog.table.median')}</span>${medians}</div>`
    : `<div class="et-few">${th('analog.table.few')}</div>`;
  const rows = (group.blocks ?? []).map(blockHtml).join('') + group.rows.map(rowHtml).join('');
  if (foldId) return `<details class="et-group" id="${esc(foldId)}"><summary class="et-group-head">${heading}${summary}</summary>${rows}</details>`;
  return `<div class="et-group"><div class="et-group-head">${heading}</div>${summary}${rows}</div>`;
}

/** The table of the view `viewId` as its analog entry stands: loading, failed (its words, or gone: one line), or loaded.
 *  `fold`, a key unique on the page (Messages passes the report's message id): every group drawn closed, the present case
 *  open; left out (a task's page), every group drawn open. */
export function eventTableHtml(entry, viewId, { fold } = {}) {
  if (entry?.status === 'failed') {
    return entry.gone === true ? `<div class="et-state">${th('analog.table.gone')}</div>` : `<div class="et-state et-failed">${esc(sayOf(entry.error))}</div>`;
  }
  if (entry?.status !== 'loaded') return `<div class="et-state">${th('analog.table.loading')}</div>`;
  const table = eventTableOf(viewId, entry.view);
  const { asked, measured, unmeasured, deals } = table.counts;
  // a view with deals counts its deals (one deal says its text, or 1 deal without one, and its coverage in words); one
  // without (or no view) its events
  const one = { deal: table.dealName ? maskExcerpt(table.dealName) : t('analog.table.oneDeal') };
  const counts = !deals ? thn('analog.table.counts', asked, { measured, unmeasured })
    : deals.asked !== 1 ? th('analog.table.deals', { n: deals.asked, all: deals.all, some: deals.some, none: deals.none })
    : deals.all === 1 ? th('analog.table.dealAll', one) : deals.some === 1 ? th('analog.table.dealSome', one) : th('analog.table.dealNone', one);
  const head = `<div class="et-head"><div class="et-title">${text(table.title)}</div>` +
    `<div class="et-counts">${counts}</div><div class="et-basis">${table.basis === null ? th('analog.table.basis') : text(table.basis.line)}</div></div>`;
  const presentHead = name => `<div class="et-group-head"><span class="et-group-name">${name}</span></div>`;
  // the present case with the other side of its deal: both symbols, a block per anchor; else its anchors as rows
  const present = table.presentBlocks?.length
    ? `<div class="et-present">${presentHead(th('analog.table.presentBoth', { symbol: maskExcerpt(table.presentSymbols[0] ?? ''), also: maskExcerpt(table.presentSymbols[1] ?? '') }))}${table.presentBlocks.map(blockHtml).join('')}</div>`
    : table.present
      ? `<div class="et-present">${presentHead(th('analog.table.present', { symbol: maskExcerpt(table.present[0]?.symbol ?? '') }))}${table.present.map(rowHtml).join('')}</div>`
      : '';
  const groups = table.groups.map((g, i) => groupHtml(g, fold ? `et-${fold}-${viewId}-${i}` : null)).join('');
  const caveats = table.caveat === 'deals' ? th('analog.table.caveatsDeals') : th('analog.table.caveats');
  return `<section class="et"><div class="et-card">${head}${present}${groups}</div><div class="et-caveats">${caveats}</div></section>`;
}

/** The tables of `viewIds` in order, read from the analog slice; none draws nothing. `fold` as eventTableHtml's. */
export function eventTablesHtml(state, viewIds, { fold } = {}) {
  if (!viewIds.length) return '';
  const views = state?.analog?.views ?? {};
  return `<div class="et-list">${viewIds.map(id => eventTableHtml(views[id], id, { fold })).join('')}</div>`;
}
