// The event table drawn (render/event-table.js): a card per event analog view — its head with the counts and the
// against-the-market line, the present case first, each group in order, a measured row's labelled chips and its market link,
// an unmeasured row muted with the market's words — and the caveats under it; a view no longer kept is one line alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eventTableHtml } from '../../client/js/render/event-table.js';
import { marketHref } from '../../client/js/host/event-table.js';
import { withTable } from '../../client/js/i18n/words.js';
import { ZH } from '../../client/js/i18n/zh.js';
import { EVENT_VIEW, EVENT_VIEW_ID, EVENT_VIEW_V2, EVENT_VIEW_V2_ID, EVENT_VIEW_V2_RAW, v2View, caseOf, dealsListView, dealCloserView, presentBothView } from './helpers/event-view.js';
import { EN } from '../../client/js/i18n/en.js';

const loaded = view => ({ status: 'loaded', view });
const draw = (entry, id = EVENT_VIEW_ID) => withTable(ZH, () => eventTableHtml(entry, id));
// the row of a case: from its label to the next row (or the group's end)
const ROW = /<div class="et-row(?: unmeasured)?">/g;
const rowOf = (h, label) => {
  const at = h.indexOf(label);
  assert.ok(at > 0, `drawn: ${label}`);
  const starts = [...h.matchAll(ROW)].map(m => m.index);
  const start = starts.filter(i => i < at).at(-1);
  const end = Math.min(...[starts.find(i => i > at), h.indexOf('<div class="et-group">', at), h.indexOf('</section>', at)].filter(i => i !== undefined && i >= 0));
  return h.slice(start, end);
};

test('a loaded view draws its head: the title, the counts and the against-the-market line', () => {
  const h = draw(loaded(EVENT_VIEW));
  assert.match(h, /<div class="et-title">CEO 风波：创始人\/职业经理人 × 被查在任\/当天离任<\/div>/);
  assert.match(h, /<div class="et-counts">6 个事件，量到 4 个，2 个量不到<\/div>/);
  assert.match(h, /<div class="et-basis">[^<]*SPY[^<]*当天[^<]*<\/div>/);
});

test('folded, as Messages draws it: each group a closed disclosure keyed by id, its head and its few-or-median line in the summary; the present case stays drawn', () => {
  const h = withTable(ZH, () => eventTableHtml(loaded(EVENT_VIEW), EVENT_VIEW_ID, { fold: 'm1' }));
  const ids = [...h.matchAll(/<details class="et-group" id="([^"]+)">/g)].map(m => m[1]);
  assert.deepEqual(ids, [`et-m1-${EVENT_VIEW_ID}-0`, `et-m1-${EVENT_VIEW_ID}-1`]);
  assert.doesNotMatch(h, /<details[^>]* open/, 'every group starts closed');
  assert.match(h, /<summary class="et-group-head"><span class="et-group-name">A 创始人\/被查·在任<\/span><span class="et-group-count">3 例 · 量到 2 例<\/span><div class="et-few">不足 8 例，不给中位数，只看个案<\/div><\/summary>/);
  // the present case is no disclosure: its rows are drawn before the first group
  assert.ok(h.indexOf('董事会宣布独立调查') > 0 && h.indexOf('董事会宣布独立调查') < h.indexOf('<details class="et-group"'));
  // a group's rows are inside its disclosure
  assert.ok(h.indexOf('Wynn Resorts') > h.indexOf(`id="et-m1-${EVENT_VIEW_ID}-0"`));
  // unfolded, as the task's page draws it: no disclosure at all
  assert.doesNotMatch(draw(loaded(EVENT_VIEW)), /<details/);
});

test('the present case first, then the groups in order, 不足 8 例 under a group with no summary', () => {
  const h = draw(loaded(EVENT_VIEW));
  const present = h.indexOf('本次 · NVDA');
  const a = h.indexOf('A 创始人/被查·在任');
  const c = h.indexOf('C 经理人/被查·在任');
  assert.ok(present > 0 && present < a && a < c, 'present, A, C');
  assert.ok(present < h.indexOf('董事会宣布独立调查') && h.indexOf('股东集体诉讼') < a, "the anchors under the present case");
  assert.equal(h.match(/不足 8 例，不给中位数，只看个案/g)?.length, 2, 'both groups have no summary');
  assert.match(h, /3 例 · 量到 2 例/);
  // a group with a summary shows its medians, labelled, in place of the sentence
  const named = EVENT_VIEW.groups.named.map((g, i) => (i === 0 ? { ...g, summary: { ...g.summary, x0: -0.05, x60: 0.031 } } : g));
  const s = draw(loaded({ ...EVENT_VIEW, groups: { ...EVENT_VIEW.groups, named } }));
  assert.equal(s.match(/不足 8 例/g)?.length, 1);
  assert.match(s, /<div class="et-median"><span class="et-median-label">中位数<\/span><span class="et-chip down"><span class="et-chip-label">当天<\/span>−5\.0%<\/span><span class="et-chip up"><span class="et-chip-label">60 天<\/span>\+3\.1%<\/span><\/div>/);
});

test("a measured row: its date and timing, its badge, its note, its three labelled chips and its 行情 › link", () => {
  const h = draw(loaded(EVENT_VIEW));
  const wynn = rowOf(h, 'Wynn Resorts · Steve Wynn');
  assert.match(wynn, /<span class="et-label">Wynn Resorts · Steve Wynn<\/span>/);
  assert.match(wynn, /<span class="et-date">2018-01-26<\/span><span class="et-timing">盘中<\/span>/);
  assert.match(wynn, /<span class="et-badge ok">已核实<\/span>/);
  assert.match(wynn, /<div class="et-note">WSJ 性行为不端报道，盘中；当日仍为董事长兼 CEO<\/div>/);
  const chips = [...wynn.matchAll(/<span class="et-chip (\w+)"><span class="et-chip-label">([^<]+)<\/span>([^<]+)<\/span>/g)].map(m => m.slice(1).join(' '));
  assert.deepEqual(chips, ['down 当天 −11.2%', 'down 5 天 −14.6%', 'up 60 天 +2.0%']);
  assert.ok(wynn.includes(`<a class="et-market" href="${marketHref(EVENT_VIEW_ID, 'WYNN', '2018-01-26', 'ev-WYNN-2018-01-26').replaceAll('&', '&amp;')}">行情 ›</a>`));
  assert.doesNotMatch(wynn, /et-shift/, 'not shifted');
  // JD: its day 0 shifted, and its flag as a small word
  const jd = rowOf(h, 'JD.com · Richard Liu');
  assert.match(jd, /<span class="et-timing">休市日<\/span><span class="et-shift">→ 按 09-04 算<\/span>/);
  assert.match(jd, /<span class="et-flag">[^<]+<\/span>/);
  // INFY: measured, its date unverified
  assert.match(rowOf(h, 'Infosys · Salil Parekh'), /<span class="et-badge warn">日期未核实<\/span>/);
  // the present case's anchors: four chips, none written as 尚无 when absent; the one with no source unverified and no link
  const q1 = rowOf(h, '董事会宣布独立调查');
  assert.deepEqual([...q1.matchAll(/<span class="et-chip-label">([^<]+)<\/span>([^<]+)</g)].map(m => `${m[1]} ${m[2]}`), ['当天 −6.5%', '次日 −11.3%', '5 天 尚无', '60 天 尚无']);
  assert.match(q1, /<span class="et-chip none">/);
  const q2 = rowOf(h, '股东集体诉讼');
  assert.match(q2, /<span class="et-badge warn">未核实<\/span>/);
  assert.doesNotMatch(q2, /et-src/, 'no source, no source link');
});

test('an unmeasured row is muted with the market\'s words and no 行情 ›; its source link kept, new tab, no referrer', () => {
  const h = draw(loaded(EVENT_VIEW));
  const chk = rowOf(h, 'Chesapeake · Aubrey McClendon');
  assert.match(chk, /^<div class="et-row unmeasured">/);
  assert.match(chk, /<div class="et-words">Nasdaq keeps no daily bars of CHK<\/div>/);
  assert.doesNotMatch(chk, /et-chip|et-market|行情/);
  assert.match(chk, /<a class="et-src" href="https:\/\/www\.oklahoman\.com\/[^"]+" target="_blank" rel="noopener noreferrer">来源 ↗<\/a>/);
  for (const m of h.matchAll(/<a class="et-src"[^>]*>/g)) assert.match(m[0], /target="_blank" rel="noopener noreferrer"/);
});

test('every text from the view is escaped, and masked as a worker\'s words', () => {
  const cases = EVENT_VIEW.cases.map((c, i) => (i === 0 ? { ...c, label: '<img src=x onerror=alert(1)>', note: 'key sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789' } : c));
  const h = draw(loaded({ ...EVENT_VIEW, title: 'a <b>title</b>', cases }));
  assert.doesNotMatch(h, /<img|<b>/);
  assert.match(h, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(h, /a &lt;b&gt;title&lt;\/b&gt;/);
  assert.doesNotMatch(h, /abcdefghijklmnopqrstuvwxyz0123456789/, 'the key masked');
});

test('the caveats are always under the card', () => {
  const h = draw(loaded(EVENT_VIEW));
  assert.match(h, /<\/div><div class="et-caveats">[^<]*不是交易依据[^<]*<\/div><\/section>$/);
  const empty = draw(loaded({ kind: 'events', title: 'Nothing found' }));
  assert.match(empty, /<div class="et-caveats">/);
});

test('loading says so; failed draws its words; a view no longer kept is one line and nothing else (Review Focus 1)', () => {
  assert.match(draw({ status: 'loading' }), /^<div class="et-state">[^<]+<\/div>$/);
  assert.match(draw(undefined), /^<div class="et-state">[^<]+<\/div>$/, 'not asked yet reads as loading');
  assert.equal(draw({ status: 'failed', error: 'HTTP 500', gone: false }), '<div class="et-state et-failed">HTTP 500</div>');
  const gone = draw({ status: 'failed', error: 'HTTP 404', gone: true });
  assert.equal(gone, '<div class="et-state">这张对标表已不再保留</div>');
  assert.doesNotMatch(gone, /HTTP|et-caveats|et-failed/);
});

// version 2 (event analog redesign Task 9)
const drawV2 = (view = EVENT_VIEW_V2, table = ZH) => withTable(table, () => eventTableHtml(loaded(view), EVENT_VIEW_V2_ID));
const chipsOf = row => [...row.matchAll(/<span class="et-chip-label">([^<]+)<\/span>([^<]+)</g)].map(m => `${m[1]} ${m[2]}`);

test('a version 1 view draws its basis line as today', () => {
  assert.match(draw(loaded(EVENT_VIEW)), /<div class="et-basis">每个百分比都是相对大盘（SPY）的涨跌；当天是第一个能对消息作出反应的交易日<\/div>/);
});

test('a version 2 view draws its basis: the base and the benchmark', () => {
  const h = drawV2();
  assert.match(h, /<div class="et-basis">从来源给出的价格起算（如发行价），对比 SPY；当天是第一个能对消息作出反应的交易日<\/div>/);
  assert.match(drawV2(EVENT_VIEW_V2_RAW), /<div class="et-basis">从来源给出的价格起算（如发行价），对比 SPY：读不到它的日线，以下是原始涨跌；[^<]+<\/div>/);
  assert.match(drawV2(EVENT_VIEW_V2, EN), /<div class="et-basis">From the price its source gives \(an offer price\), against SPY; Day 0 is the first session that could react<\/div>/);
});

test('a version 2 row: six chips on its row, its price, its listing day', () => {
  const h = drawV2();
  const lsta = rowOf(h, 'LSTA 上市');
  assert.deepEqual(chipsOf(lsta), ['当天 +9.1%', '5 天 −4.3%', '20 天 −11.9%', '60 天 −20.5%', '120 天 −10.2%', '250 天 +6.2%']);
  assert.equal(lsta.match(/<div class="et-chips">/g)?.length, 1, 'one chips row');
  assert.match(lsta, /<span class="et-price">价格 51\.00<\/span>/);
  assert.match(lsta, /<span class="et-flag">上市首日<\/span>/);
  assert.doesNotMatch(lsta, /et-split|跳过/);
  assert.ok(lsta.includes(`href="${marketHref(EVENT_VIEW_V2_ID, 'LSTA', '2023-09-14', 'ev-LSTA-2023-09-14', 250).replaceAll('&', '&amp;')}"`));
  const ant = rowOf(h, 'ANT 上市');
  assert.deepEqual(chipsOf(ant), ['当天 +18.3%', '5 天 +4.1%', '20 天 尚无', '60 天 尚无', '120 天 尚无', '250 天 尚无']);
  assert.match(ant, /价格 83\.00/);
  assert.match(ant, /上市首日/);
});

test('a day 0 after a first bar is drawn where the listing day is; an open far under its price is drawn with the flags', () => {
  const view = v2View({ cases: [
    caseOf({ id: 'after', label: 'AFTER', afterFirstBar: true, tapeRan: false }),
    caseOf({ id: 'far', symbol: 'BBB', label: 'FAR', flags: ['openFarUnderPrice'] }),
  ] });
  const zh = drawV2(view);
  assert.match(rowOf(zh, 'AFTER'), /<span class="et-flag">起算日是它第一根日线的后一天<\/span><span class="et-flag">未做量能核对<\/span>/);
  assert.match(rowOf(zh, 'FAR'), /<span class="et-flag">开盘远低于它的价格：请核对两者是否同为当日价格<\/span><\/div>/);
  assert.doesNotMatch(rowOf(zh, 'FAR'), /起算日/);
  assert.doesNotMatch(rowOf(zh, 'AFTER'), /开盘远低于/);
  const en = drawV2(view, EN);
  assert.match(en, /<span class="et-flag">Day 0 is the session after its first bar<\/span>/);
  assert.match(en, /<span class="et-flag">Opened far under its price: check both are in that day's dollars<\/span>/);
  assert.doesNotMatch(drawV2(), /起算日是它|开盘远低于/);
});

test('a split row: 按拆股折算 ×4 with its split record link, new tab, no referrer, and its own badge', () => {
  const splb = rowOf(drawV2(), 'SPLB 上市');
  assert.match(splb, /<span class="et-price">价格 160\.00<\/span>/);
  assert.match(splb, /<span class="et-split">按拆股折算 ×4<\/span><a class="et-src" href="https:\/\/example\.com\/splb-splits" target="_blank" rel="noopener noreferrer">拆股来源 ↗<\/a><span class="et-badge ok">已核实<\/span>/);
  const cases = EVENT_VIEW_V2.cases.map(c => (c.splits ? { ...c, splits: { ...c.splits, source: 'javascript:alert(1)', opened: false, verified: false } } : c));
  const bad = rowOf(drawV2({ ...EVENT_VIEW_V2, cases }), 'SPLB 上市');
  assert.doesNotMatch(bad, /javascript:|拆股来源/);
  assert.match(bad, /<span class="et-split">按拆股折算 ×4<\/span><span class="et-badge warn">未核实<\/span>/);
  assert.match(drawV2(EVENT_VIEW_V2, EN), /<span class="et-split">Split-adjusted ×4<\/span><a class="et-src" [^>]+>Split record ↗<\/a>/);
});

test('a skipped row says how many sessions; an unmeasured one its words and its price', () => {
  const h = drawV2();
  const skpd = rowOf(h, 'SKPD 恢复交易');
  assert.match(skpd, /<span class="et-shift">→ 按 03-24 算<\/span><span class="et-flag">跳过 10 个交易日<\/span>/);
  assert.doesNotMatch(skpd, /上市首日/);
  assert.match(drawV2(EVENT_VIEW_V2, EN), /<span class="et-flag">Skipped 10 sessions<\/span>/);
  const tiec = rowOf(h, 'TIEC 上市');
  assert.match(tiec, /^<div class="et-row unmeasured">/);
  assert.match(tiec, /<div class="et-words">no first-day open from its source: its price cannot be tied to the bars<\/div>/);
  assert.match(tiec, /价格 68\.00/);
});

test('a version 2 group with medians shows its first and last horizon', () => {
  const at = EVENT_VIEW_V2.groups.named[0].summary.at.map(a => ({ ...a, median: a.k === 0 ? -0.05 : a.k === 250 ? 0.031 : 0.5 }));
  const view = { ...EVENT_VIEW_V2, groups: { ...EVENT_VIEW_V2.groups, named: [{ ...EVENT_VIEW_V2.groups.named[0], summary: { ...EVENT_VIEW_V2.groups.named[0].summary, at } }] } };
  assert.match(drawV2(view), /<div class="et-median"><span class="et-median-label">中位数<\/span><span class="et-chip down"><span class="et-chip-label">当天<\/span>−5\.0%<\/span><span class="et-chip up"><span class="et-chip-label">250 天<\/span>\+3\.1%<\/span><\/div>/);
  assert.match(drawV2(), /不足 8 例/);
});

test('a version 2 group median over fewer cases than the group says how many, in parentheses after the figure', () => {
  const at = EVENT_VIEW_V2.groups.named[0].summary.at.map(a => ({ ...a, n: a.k === 250 ? 8 : 14, median: a.k === 0 ? -0.05 : a.k === 250 ? 0.031 : 0.5 }));
  const view = { ...EVENT_VIEW_V2, groups: { ...EVENT_VIEW_V2.groups, named: [{ ...EVENT_VIEW_V2.groups.named[0], summary: { ...EVENT_VIEW_V2.groups.named[0].summary, n: 14, at } }] } };
  assert.match(drawV2(view), /<div class="et-median"><span class="et-median-label">中位数<\/span><span class="et-chip down"><span class="et-chip-label">当天<\/span>−5\.0%<\/span><span class="et-chip up"><span class="et-chip-label">250 天<\/span>\+3\.1% \(8 例\)<\/span><\/div>/);
  assert.match(drawV2(view, EN), /<span class="et-chip-label">250 days?<\/span>\+3\.1% \(8 cases\)<\/span>/);
});

test('a case older than the benchmark\'s bars shows its raw chips, said to be raw, never a row of 尚无', () => {
  const old = c => (c.id === 'ev-SKPD-2021-03-10' ? { ...c, measure: { ...c.measure, changes: c.measure.changes.map(ch => ({ ...ch, x: null })) } } : c);
  const h = drawV2({ ...EVENT_VIEW_V2, cases: EVENT_VIEW_V2.cases.map(old) });
  const skpd = rowOf(h, 'SKPD 恢复交易');
  assert.deepEqual(chipsOf(skpd), ['当天 +3.0%', '5 天 +1.8%', '20 天 −1.4%', '60 天 −3.2%', '120 天 −3.9%', '250 天 −4.8%']);
  assert.match(skpd, /<div class="et-chips"><span class="et-flag">原始涨跌：SPY 没有可比的价格<\/span>/);
  // a case with a figure against it at some horizon keeps its own chips; a raw view says it once, in its head
  assert.doesNotMatch(rowOf(h, 'ANT 上市'), /原始涨跌/);
  assert.doesNotMatch(drawV2(EVENT_VIEW_V2_RAW), /原始涨跌：/);
  assert.match(drawV2({ ...EVENT_VIEW_V2, cases: EVENT_VIEW_V2.cases.map(old) }, EN), /<span class="et-flag">Raw changes: no SPY price to compare with<\/span>/);
  // every horizon still ahead (no raw change either): not said to be raw
  const ahead = c => (c.id === 'ev-SKPD-2021-03-10' ? { ...c, measure: { ...c.measure, changes: c.measure.changes.map(ch => ({ ...ch, r: null, x: null })) } } : c);
  assert.doesNotMatch(rowOf(drawV2({ ...EVENT_VIEW_V2, cases: EVENT_VIEW_V2.cases.map(ahead) }), 'SKPD 恢复交易'), /原始涨跌/);
});

test('a measured row whose volume was not checked says so, unless it is a listing day', () => {
  const unchecked = c => (c.id === 'ev-SKPD-2021-03-10' || c.id === 'ev-LSTA-2023-09-14' ? { ...c, tapeRan: false } : c);
  const h = drawV2({ ...EVENT_VIEW_V2, cases: EVENT_VIEW_V2.cases.map(unchecked) });
  assert.match(rowOf(h, 'SKPD 恢复交易'), /<span class="et-flag">未做量能核对<\/span>/);
  assert.doesNotMatch(rowOf(h, 'LSTA 上市'), /未做量能核对/);
  assert.doesNotMatch(rowOf(h, 'TIEC 上市'), /未做量能核对/);
  assert.doesNotMatch(drawV2(), /未做量能核对/);
  assert.match(drawV2({ ...EVENT_VIEW_V2, cases: EVENT_VIEW_V2.cases.map(unchecked) }, EN), /<span class="et-flag">No volume check<\/span>/);
});

test("day 0's open says how the benchmark is measured", () => {
  const view = { ...EVENT_VIEW_V2, parameters: { ...EVENT_VIEW_V2.parameters, base: 'day0_open' } };
  assert.match(drawV2(view), /<div class="et-basis">从当天开盘起算（大盘按 09:30 开盘价），对比 SPY；/);
  assert.match(drawV2(view, EN), /<div class="et-basis">From Day 0&#39;s open \(the benchmark from its 09:30 open\), against SPY;/);
});

// ── a view with deals (event analogs for deals) ──

test('a block draws its head once and a line per row; a gone side is a dashed line that says so', () => {
  const html = eventTableHtml({ status: 'loaded', view: dealsListView() }, 'an-20261204-0a1b2c3d');
  assert.match(html, /<div class="et-counts">2 deals: 1 with every listed side measured, 1 with some, 0 with none<\/div>/);
  assert.equal((html.match(/class="et-block"/g) ?? []).length, 2);
  assert.match(html, /<span class="et-n">1<\/span><span class="et-label">A–B 2016<\/span>/);
  assert.match(html, /class="et-line unmeasured"[^>]*>.*B \(target\).*No longer trades: no bars to measure/s);
  assert.match(html, /One deal has several rows here: no median/);
  assert.ok(!html.includes('Fewer than 8 cases'), 'a dependent group says why, not that it is small');
  assert.match(html, /A company that was bought no longer trades/);
  assert.equal((html.match(/one holder led both/g) ?? []).length, 1, 'a shared note is drawn once');
});

test('the present case with its other side names both symbols and draws a line for each', () => {
  const html = eventTableHtml({ status: 'loaded', view: presentBothView() }, 'v');
  assert.match(html, /This time · TSLA and SPCX/);
  assert.match(html, /committees disclosed/);
  assert.match(html, /SPCX.*its bars start 2026-06-12/s);
});

test('a view of today\'s kind draws as before', () => {
  const html = eventTableHtml({ status: 'loaded', view: v2View({ cases: [caseOf({})] }) }, 'v');
  assert.ok(!html.includes('et-block') && html.includes('et-row') && html.includes('1 event, 1 measured, 0 could not be'));
});

test('a gone side says so in the page\'s language, never the view\'s English words', () => {
  const h = draw(loaded(dealsListView()), 'v');
  assert.match(h, /class="et-line unmeasured"[^>]*>.*B \(target\).*已不再交易/s);
  assert.ok(!h.includes('no longer trades: there are no bars to measure'));
  assert.match(h, /<div class="et-counts">2 起并购/);
  assert.match(h, /同一起并购的各行并不独立/);
});

test('a line whose day 0 differs from its block\'s shows its own; one that shares it does not', () => {
  const view = v2View({ cases: [
    caseOf({ id: 'x1', symbol: 'XXX', label: 'X side', deal: 'X–Y 2020', date: '2020-01-02', timing: 'post', day0: '2020-01-03' }),
    caseOf({ id: 'y1', symbol: 'YYY', label: 'Y side', deal: 'X–Y 2020', date: '2020-01-02', timing: 'post', day0: '2020-01-06' }),
  ] });
  const h = eventTableHtml(loaded(view), 'v');
  const lines = h.split('class="et-line').slice(1);
  assert.equal(lines.length, 2);
  assert.ok(!lines[0].includes('counted on'), 'the first line shares the block\'s day 0');
  assert.match(lines[1], /→ counted on 01-06/);
  assert.match(h, /class="et-block-head".*→ counted on 01-03/s);
});

test('a line does not repeat its block\'s head: the present anchor\'s label is drawn once in its block', () => {
  const html = eventTableHtml(loaded(presentBothView()), 'v');
  const block = html.slice(html.indexOf('<div class="et-block">'), html.indexOf('<div class="et-group">'));
  assert.equal((block.match(/committees disclosed/g) ?? []).length, 1);
  assert.match(block, /<span class="et-symbol">TSLA<\/span>/);
  assert.match(block, /<span class="et-symbol">SPCX<\/span>/);
  // a line whose label is not the head keeps it
  assert.match(eventTableHtml(loaded(dealsListView()), 'v'), /<span class="et-symbol">AAA<\/span><span class="et-label">acquirer<\/span>/);
});

test('one deal looked at closer says its coverage in the head, and that its rows give no median', () => {
  const html = eventTableHtml(loaded(dealCloserView()), 'v');
  assert.match(html, /<div class="et-counts">C–D 2022: every listed side measured<\/div>/);
  assert.match(html, /<div class="et-few">One deal has several rows here: no median<\/div>/);
  assert.ok(!html.includes('Fewer than 8 cases'), 'a dependent group says why, not that it is small');
});

test('one deal with a gone side says some of its sides were measured; with only a gone side, none', () => {
  const gone = over => caseOf({ id: 'g', symbol: null, label: 'B (target)', deal: 'A–B 2016', gone: true, state: 'unmeasured', measure: null, day0: null, words: 'no longer trades: there are no bars to measure', ...over });
  const deals = [{ n: 1, name: 'A–B 2016', sides: [], coverage: 'some' }];
  const some = v2View({ cases: [caseOf({ id: 'a', label: 'acquirer', deal: 'A–B 2016' }), gone({})], deals, coverage: { deals: { asked: 1, all: 0, some: 1, none: 0 } } });
  const none = v2View({ cases: [gone({})], deals: [{ ...deals[0], coverage: 'none' }], coverage: { deals: { asked: 1, all: 0, some: 0, none: 1 } } });
  assert.match(eventTableHtml(loaded(some), 'v'), /<div class="et-counts">A–B 2016: some of its listed sides measured<\/div>/);
  assert.match(eventTableHtml(loaded(none), 'v'), /<div class="et-counts">A–B 2016: no listed side measured<\/div>/);
  assert.match(draw(loaded(some), 'v'), /<div class="et-counts">A–B 2016：列出的各方只量到一部分<\/div>/);
  assert.match(draw(loaded(none), 'v'), /<div class="et-counts">A–B 2016：列出的各方都没量到<\/div>/);
  assert.match(draw(loaded(dealCloserView()), 'v'), /<div class="et-counts">C–D 2022：列出的各方都量到了<\/div>/);
  // two or more deals keep the counted line
  assert.match(eventTableHtml(loaded(dealsListView()), 'v'), /<div class="et-counts">2 deals: 1 with every listed side measured, 1 with some, 0 with none<\/div>/);
});

test('with several deals a block head is its number, the deal, then the stage its lines share', () => {
  const staged = (id, symbol, deal, stage, date) => caseOf({ id, symbol, label: symbol, deal, stage, date, day0: date });
  const html = eventTableHtml(loaded(v2View({
    cases: [staged('p1', 'AAA', 'A–B 2016', 'offer', '2016-06-21'), staged('p2', 'BBB', 'A–B 2016', 'offer', '2016-06-21'), staged('q1', 'CCC', 'C–D 2022', 'vote', '2022-10-14')],
    deals: [{ n: 1, name: 'A–B 2016', sides: [], coverage: 'all' }, { n: 2, name: 'C–D 2022', sides: [], coverage: 'all' }],
  })), 'v');
  assert.match(html, /<div class="et-block-head"><span class="et-n">1<\/span><span class="et-label">A–B 2016<\/span><span class="et-stage">offer<\/span><span class="et-date">/);
  assert.match(html, /<div class="et-block-head"><span class="et-n">2<\/span><span class="et-label">C–D 2022<\/span><span class="et-stage">vote<\/span><span class="et-date">/);
  // one deal: the head is as it was, its stage alone
  assert.match(eventTableHtml(loaded(dealCloserView()), 'v'), /<div class="et-block-head"><span class="et-label">proposal public<\/span><span class="et-date">/);
});

test('one deal with no text to name falls back to 1 deal in the count line', () => {
  const view = v2View({ cases: [caseOf({ deal: 'A–B 2016' })], coverage: { deals: { asked: 1, all: 1, some: 0, none: 0 } } });
  assert.match(eventTableHtml(loaded(view), 'v'), /<div class="et-counts">1 deal: every listed side measured<\/div>/);
  assert.match(draw(loaded(view), 'v'), /<div class="et-counts">1 起并购：列出的各方都量到了<\/div>/);
});

test('two sides staged differently on one day: each line draws its own stage before its label', () => {
  const view = v2View({ cases: [
    caseOf({ id: 'x1', symbol: 'XXX', label: 'X side', deal: 'X–Y 2020', stage: 'offer', date: '2020-01-02', day0: '2020-01-03' }),
    caseOf({ id: 'y1', symbol: 'YYY', label: 'Y side', deal: 'X–Y 2020', stage: 'board backs it', date: '2020-01-02', day0: '2020-01-03' }),
  ] });
  const html = eventTableHtml(loaded(view), 'v');
  assert.match(html, /<span class="et-symbol">XXX<\/span><span class="et-stage">offer<\/span><span class="et-label">X side<\/span>/);
  assert.match(html, /<span class="et-symbol">YYY<\/span><span class="et-stage">board backs it<\/span><span class="et-label">Y side<\/span>/);
  // a block headed by the stage its lines share draws no stage on a line
  assert.ok(!eventTableHtml(loaded(dealsListView()), 'v').includes('et-stage'));
});

test('the deals caveat ends as the events caveat does', () => {
  const view = loaded(dealsListView());
  assert.match(eventTableHtml(view, 'v'), /<div class="et-caveats">A company that was bought no longer trades and cannot be measured, so the measured targets come mostly from deals that broke\. The rows of one deal are not independent\. These are the deals one search found\. Not a basis for a trade\.<\/div>/);
  assert.match(draw(view, 'v'), /<div class="et-caveats">被收购的公司已不再交易，量不到，所以量到的被收购方多半来自没做成的并购；同一起并购的各行并不独立；这些只是一次搜索找到的并购；不是交易依据。<\/div>/);
});

test('HTML-like text as a deal, a stage, a label or a symbol never reaches the page as markup', () => {
  const B = '<b>x</b>';
  const two = v2View({
    cases: [
      caseOf({ id: 'h1', symbol: B, label: B, deal: B, stage: B, date: '2020-01-02', day0: '2020-01-03' }),
      caseOf({ id: 'h2', symbol: 'AAA', label: 'A', deal: B, stage: 'other', date: '2020-01-02', day0: '2020-01-03' }),
      caseOf({ id: 'h3', symbol: 'CCC', label: 'C', deal: 'C–D', date: '2020-02-03', day0: '2020-02-04' }),
    ],
    deals: [{ n: 1, name: B, sides: [], coverage: 'all' }, { n: 2, name: 'C–D', sides: [], coverage: 'all' }],
  });
  const one = v2View({ cases: [caseOf({ id: 'h1', symbol: B, label: B, deal: B, stage: B })], deals: [{ n: 1, name: B, sides: [], coverage: 'all' }], coverage: { deals: { asked: 1, all: 1, some: 0, none: 0 } } });
  for (const view of [two, one]) {
    for (const html of [eventTableHtml(loaded(view), 'v'), draw(loaded(view), 'v')]) {
      assert.ok(!html.includes('<b>'), html);
      assert.ok(html.includes('&lt;b&gt;x&lt;/b&gt;'), html);
    }
  }
});
