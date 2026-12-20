// Markets › Flows' pure view (spec 2026-12-05-market-flows §5.6): the tab's four choices made valid and the query they ask, a figure in
// its currency's words, and the table on screen as the page draws it — the controls, one line per measure, the columns each measure has,
// the rows with their figures worded, the estimate's bar and the market page a row opens, the total, a partial read, the empty states —
// in ids and values: every sentence is the page's (render/flows.js), the market's notes are printed as they come.
import test from 'node:test';
import assert from 'node:assert/strict';
import { flowsOf } from '../../client/js/wire/flows.js';
import { flowsChoiceOf, flowsQueryOf, flowsViewOf, moneyWord, pctWord, FLOWS_FIRST } from '../../client/js/host/flows-view.js';
import {
  flowsAnswer, CN_MISSING, usSector, cnSector, cnStock, hkStock, hkMarket, twSector, krMarket, cryptoChain,
} from './helpers/flows.js';

const MINUS = '−';   // the minus sign
const NONE = '—';    // the em dash: no figure
// the tab with `table` read and kept for the choices it answers (null: none read, on the first choices), with the read's status and message
function shown(table, { status = 'ready', message = null } = {}) {
  const on = table ?? FLOWS_FIRST;
  const flows = { region: on.region, unit: on.unit, window: on.window, sort: on.sort, read: {} };
  flows.read[flowsQueryOf(flows)] = { status, data: table === null ? null : flowsOf(flowsAnswer(table)).table, at: 1, message };
  return flows;
}
const ids = xs => xs.map(x => x.id);
const texts = (row, columns) => columns.slice(1).map(c => row.cells[c.id].text);

test('a figure in its currency: its sign, the currency\'s mark, then billions to two places, millions and thousands whole', () => {
  assert.equal(moneyWord(-20_935_000_000, 'CNY'), `${MINUS}¥20.94B`);
  assert.equal(moneyWord(996_000_000, 'CNY'), '+¥996M');
  assert.equal(moneyWord(null, 'USD'), NONE);
  assert.equal(moneyWord(undefined, 'USD'), NONE);
  assert.equal(moneyWord(0, 'USD'), '$0', 'no sign for nothing');
  assert.equal(moneyWord(-1_007.9e9, 'KRW'), `${MINUS}₩1,007.90B`);
  assert.equal(moneyWord(3_710_908_200, 'HKD'), '+HK$3.71B');
  assert.equal(moneyWord(-36.18e9, 'TWD'), `${MINUS}NT$36.18B`);
  assert.equal(moneyWord(41_500, 'USD'), '+$42K');
  assert.equal(moneyWord(-512, 'USD'), `${MINUS}$512`);
  // a figure that rounds up into the next size is said in it
  assert.equal(moneyWord(999_600_000, 'USD'), '+$1.00B');
  assert.equal(moneyWord(999_999, 'USD'), '+$1M');
  assert.equal(moneyWord(999.6, 'USD'), '+$1K');
  // an amount in circulation has no sign
  assert.equal(moneyWord(128.61e9, 'USD', { signed: false }), '$128.61B');
});

test('a percent to two places with its sign; none is the em dash', () => {
  assert.deepEqual([pctWord(-4.8), pctWord(0.4), pctWord(0), pctWord(null)], [`${MINUS}4.80%`, '+0.40%', '0.00%', NONE]);
});

test("the tab's choices made valid: a region it does not have is US; a unit, a window and a sort the table does not carry are its first", () => {
  assert.deepEqual(FLOWS_FIRST, { region: 'us', unit: 'sector', window: '1d', sort: 'in' });
  assert.deepEqual(flowsChoiceOf(undefined), FLOWS_FIRST);
  assert.deepEqual(flowsChoiceOf({ region: 'jp', unit: 'stock', window: '5d', sort: 'out' }), FLOWS_FIRST);
  assert.deepEqual(flowsChoiceOf({ region: 'cn', unit: 'market', window: '20d', sort: 'sideways' }), { region: 'cn', unit: 'sector', window: '1d', sort: 'in' });
  assert.deepEqual(flowsChoiceOf({ region: 'cn', unit: 'stock', window: '10d', sort: 'out' }), { region: 'cn', unit: 'stock', window: '10d', sort: 'out' });
  assert.deepEqual(flowsChoiceOf({ region: 'cn', unit: 'sector', window: '5d', sort: 'out' }), { region: 'cn', unit: 'sector', window: '5d', sort: 'in' }, 'a sector table has no sort');
  assert.equal(flowsQueryOf({}), 'region=us&unit=sector&window=1d&sort=in');
  assert.equal(flowsQueryOf({ region: 'cn', unit: 'stock', window: '5d', sort: 'out' }), 'region=cn&unit=stock&window=5d&sort=out');
  assert.equal(flowsQueryOf({ region: 'crypto', window: '30d' }), 'region=crypto&unit=chain&window=30d&sort=in');
});

test('the controls: the six regions, the unit where a region has two, the table\'s windows, and the sort on a stock table alone', () => {
  const us = flowsViewOf(shown(usSector())).controls;
  assert.deepEqual(us.regions, ['us', 'cn', 'hk', 'tw', 'kr', 'crypto'].map(id => ({ id, current: id === 'us' })));
  assert.deepEqual(us.units, []);
  assert.deepEqual(us.windows, [{ id: '1d', current: true }, { id: '5d', current: false }, { id: '20d', current: false }]);
  assert.deepEqual(us.sorts, []);
  const hk = flowsViewOf(shown(hkStock())).controls;
  assert.deepEqual(hk.units, [{ id: 'stock', current: true }, { id: 'market', current: false }]);
  assert.deepEqual(hk.windows, [{ id: '1d', current: true }]);
  assert.deepEqual(hk.sorts, [{ id: 'in', current: true }, { id: 'out', current: false }]);
  assert.deepEqual(flowsViewOf(shown(hkMarket())).controls.sorts, [], "the two legs are no ranking");
  assert.deepEqual(flowsViewOf(shown(cnStock({ sort: 'out' }))).controls.sorts, [{ id: 'in', current: false }, { id: 'out', current: true }]);
  // the controls are the choices', before any answer
  const asked = flowsViewOf({ region: 'cn', unit: 'stock', window: '5d', sort: 'out', read: {} }).controls;
  assert.deepEqual([asked.units.find(u => u.current).id, asked.windows.find(w => w.current).id, asked.sorts.find(s => s.current).id], ['stock', '5d', 'out']);
});

test('US: sector, change, 1, 5 and 20 days of creations, then the estimate; a line for each of the two measures', () => {
  const v = flowsViewOf(shown(usSector()));
  assert.deepEqual(ids(v.columns), ['name', 'change', 'creations.1d', 'creations.5d', 'creations.20d', 'estimate.1d']);
  assert.deepEqual(v.lines, [{ measure: 'creations', source: 'State Street', asOf: '2026-12-03' }, { measure: 'estimate', source: 'Eastmoney · delayed', asOf: '2026-12-04' }]);
  assert.deepEqual([v.region, v.unit, v.measure, v.window, v.currency], ['us', 'sector', 'creations', '1d', 'USD']);
  const xlf = v.rows[0];
  assert.deepEqual([xlf.id, xlf.name, xlf.opens, xlf.bar], ['XLF', 'Financials', 'stock:XLF', null]);
  assert.deepEqual(texts(xlf, v.columns), [`${MINUS}0.27%`, '+$263M', `${MINUS}$563M`, `${MINUS}$256M`, `${MINUS}$77M`]);
  assert.deepEqual([xlf.cells['creations.1d'].tone, xlf.cells['creations.5d'].tone, xlf.cells['creations.1d'].value], ['up', 'down', 263e6]);
  assert.deepEqual([v.total, v.partial, v.empty, v.message, v.notes, v.stale], [null, null, null, null, [], false]);
  // Eastmoney not read: the table answers with its first measure, the estimate's column empty and the market's note
  const bare = usSector({ measures: usSector().measures.slice(0, 1), notes: ["Eastmoney's estimate was not read"] });
  for (const r of bare.rows) { delete r.flows.estimate; delete r.changePct; }
  const without = flowsViewOf(shown(bare));
  assert.deepEqual(ids(without.columns), ids(v.columns));
  assert.deepEqual(without.lines.map(l => l.measure), ['creations']);
  assert.deepEqual([without.rows[0].cells['estimate.1d'].text, without.rows[0].cells.change.text], [NONE, NONE]);
  assert.deepEqual(without.notes, ["Eastmoney's estimate was not read"]);
});

test("China A's sectors: the estimate with its bar, its share of turnover, the other windows, and each sector's lead", () => {
  const v = flowsViewOf(shown(cnSector()));
  assert.deepEqual(v.columns, [
    { id: 'name', kind: 'name' }, { id: 'change', kind: 'pct' }, { id: 'estimate.1d', kind: 'bar', measure: 'estimate', window: '1d' },
    { id: 'share', kind: 'pct', measure: 'estimate' }, { id: 'estimate.5d', kind: 'money', measure: 'estimate', window: '5d' },
    { id: 'estimate.10d', kind: 'money', measure: 'estimate', window: '10d' },
  ]);
  assert.deepEqual(v.lines, [{ measure: 'estimate', source: 'Eastmoney · delayed', asOf: '2026-12-04' }]);
  const first = v.rows[0], last = v.rows.at(-1);
  assert.deepEqual([first.name, first.lead, first.opens], ['农林牧渔', { id: '002086', name: '东方海洋' }, null]);
  assert.deepEqual(texts(first, v.columns), [`${MINUS}2.04%`, '+¥996M', '+4.05%', '+¥520M', `${MINUS}¥68M`]);
  assert.deepEqual(texts(last, v.columns), [`${MINUS}4.80%`, `${MINUS}¥20.94B`, `${MINUS}3.72%`, `${MINUS}¥24.72B`, '+¥15.60B']);
  // the largest figure in the table is the full bar; an inflow runs right, an outflow left
  assert.deepEqual(last.bar, { side: 'out', width: 1 });
  assert.deepEqual(first.bar, { side: 'in', width: 0.048 });
  // a partial read: how many of how many, whose figure, and the names not read
  assert.deepEqual(v.partial, { rows: 24, of: 31, measure: 'estimate', source: 'Eastmoney · delayed', missing: CN_MISSING });
  // at 5 days: that window carries the bar, the others follow in the table's order
  const five = flowsViewOf(shown(cnSector({ window: '5d' })));
  assert.deepEqual(ids(five.columns), ['name', 'change', 'estimate.5d', 'share', 'estimate.1d', 'estimate.10d']);
  assert.deepEqual(five.rows.at(-1).bar, { side: 'out', width: 1 });
});

test("a stock table opens each share's page; a figure not given is the em dash with no bar", () => {
  const value = cnStock();
  value.rows[1].flows.estimate['1d'] = null;
  const v = flowsViewOf(shown(value));
  assert.deepEqual(v.rows.map(r => r.opens), ['cn:600519', 'cn:300750', 'cn:601288']);
  assert.deepEqual([v.rows[0].cells['estimate.10d'].text, v.rows[0].cells['estimate.10d'].tone], [NONE, 'flat']);
  assert.deepEqual([v.rows[1].cells['estimate.1d'].text, v.rows[1].bar], [NONE, null]);
  assert.equal(v.partial, null, 'a top list has no count to be read of');
  const hk = flowsViewOf(shown(hkStock()));
  assert.deepEqual(ids(hk.columns), ['name', 'change', 'estimate.1d', 'share']);
  assert.deepEqual(hk.rows.map(r => r.opens), ['hk:02318', 'hk:09961', 'hk:02513', 'hk:00992', 'hk:01211', 'hk:09618']);
  assert.equal(hk.rows[0].cells['estimate.1d'].text, '+HK$263M');
  // a venue the face has no page for, or a symbol of another shape, opens nothing
  const odd = hkStock();
  odd.rows[0].opens = { venue: 'lse', symbol: 'VOD' };
  odd.rows[1].opens = { venue: 'hk', symbol: '700' };
  odd.rows[2].opens = { venue: 'cboe', symbol: 'not a ticker' };
  assert.deepEqual(flowsViewOf(shown(odd)).rows.slice(0, 3).map(r => r.opens), [null, null, null]);
});

test("Taiwan: net, then the three groups; all listed companies' as the total", () => {
  const v = flowsViewOf(shown(twSector()));
  assert.deepEqual(ids(v.columns), ['name', 'institutions.1d', 'foreign', 'trusts', 'dealers']);
  assert.deepEqual(v.lines, [{ measure: 'institutions', source: 'TWSE', asOf: '2026-12-04' }]);
  assert.deepEqual(texts(v.rows.at(-1), v.columns), [`${MINUS}NT$20.73B`, `${MINUS}NT$21.05B`, '+NT$3.92B', `${MINUS}NT$3.59B`]);
  assert.deepEqual(texts(v.rows[1], v.columns), ['+NT$790M', '+NT$760M', 'NT$0', '+NT$40M']);
  assert.deepEqual([v.total.id, v.total.name, v.total.opens, v.total.bar], ['total', 'All listed companies', null, null]);
  assert.deepEqual(texts(v.total, v.columns), [`${MINUS}NT$36.18B`, NONE, NONE, NONE]);
  assert.deepEqual(v.notes, ["212 of TWSE's rows are not listed companies with an industry (ETFs and the like) and are left out"]);
});

test("Korea: three figures, one an investor type; Hong Kong's southbound: two legs", () => {
  const kr = flowsViewOf(shown(krMarket()));
  assert.deepEqual(ids(kr.columns), ['name', 'investors.1d']);
  assert.deepEqual(kr.rows.map(r => [r.id, r.cells['investors.1d'].text, r.cells['investors.1d'].tone]), [
    ['individuals', `${MINUS}₩414.20B`, 'down'], ['foreigners', `${MINUS}₩1,007.90B`, 'down'], ['institutions', '+₩470.60B', 'up'],
  ]);
  const hk = flowsViewOf(shown(hkMarket()));
  assert.deepEqual(ids(hk.columns), ['name', 'southbound.1d']);
  assert.deepEqual(hk.rows.map(r => [r.id, r.cells['southbound.1d'].text]), [['southbound-sh', '+HK$3.71B'], ['southbound-sz', '+HK$70M']]);
  assert.deepEqual(hk.lines, [{ measure: 'southbound', source: 'Eastmoney', asOf: '2026-12-04' }]);
});

test('crypto: each chain in circulation and its change at each window, the total of all dollar stablecoins last', () => {
  const v = flowsViewOf(shown(cryptoChain()));
  assert.deepEqual(ids(v.columns), ['name', 'amount', 'supply.1d', 'supply.7d', 'supply.30d']);
  assert.deepEqual(texts(v.rows.find(r => r.id === 'ethereum'), v.columns), ['$128.61B', `${MINUS}$35M`, `${MINUS}$164M`, `${MINUS}$7.68B`]);
  assert.equal(v.rows.find(r => r.id === 'ethereum').cells.amount.tone, null, 'an amount is no move');
  assert.deepEqual([v.total.name, ...texts(v.total, v.columns)], ['All dollar stablecoins', '$280.00B', `${MINUS}$410M`, `${MINUS}$1.71B`, `${MINUS}$12.57B`]);
  assert.deepEqual(v.notes, ["A window's change counts only the stablecoins that have a figure at its start."]);
  assert.equal(v.partial, null);
});

test('before an answer the tab is loading; a failure with nothing kept is the market\'s words; an answer with no rows is none', () => {
  const asked = flowsViewOf({ ...FLOWS_FIRST, read: {} });
  assert.deepEqual([asked.empty, asked.rows, asked.columns, asked.lines, asked.message], ['loading', [], [], [], null]);
  const loading = flowsViewOf(shown(null, { status: 'loading' }));
  assert.equal(loading.empty, 'loading');
  const failed = flowsViewOf(shown(null, { status: 'error', message: 'Eastmoney is not answering: A-share flows cannot be read now' }));
  assert.deepEqual([failed.empty, failed.message, failed.rows], ['failed', 'Eastmoney is not answering: A-share flows cannot be read now', []]);
  const none = flowsViewOf(shown(hkStock({ rows: [], read: { rows: 0, of: null } })));
  assert.deepEqual([none.empty, none.rows.length, none.lines.length], ['none', 0, 1]);
  // a refresh that failed over the table kept: the table, and the market's words beside it
  const kept = flowsViewOf(shown(krMarket(), { status: 'error', message: 'Naver is not answering' }));
  assert.deepEqual([kept.empty, kept.rows.length, kept.message], [null, 3, 'Naver is not answering']);
  // a table kept for other choices is never drawn under these
  const other = shown(cnSector());
  const moved = flowsViewOf({ ...other, region: 'us', unit: 'sector', window: '1d' });
  assert.deepEqual([moved.empty, moved.rows.length, moved.region], ['loading', 0, 'us']);
  // the proxy re-serving its last read: the table as it was, said stale
  const stale = shown(krMarket());
  stale.read[flowsQueryOf(stale)].data = flowsOf({ ...flowsAnswer(krMarket()), stale: true }).table;
  assert.equal(flowsViewOf(stale).stale, true);
});
