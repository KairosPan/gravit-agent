// Markets › Flows on the page (spec 2026-12-05-market-flows §5.6; canvas FlowsCN, FlowsOthers): the tab's controls — Region, the
// single-choice pill with its six markets; Unit only where the region has two; Window where the table carries more than one; Sort on a
// stock table — one line a measure above the table saying what its number is, whose and as of when; the table in the measure's columns
// (the estimate's bar, Taiwan's three groups, Korea's three investor types side by side, a total last); the partial line under it; a
// failed read's sentence alone. The view hands ids and values (host/flows-view.js); every sentence is the page's, the market's notes and
// a refusal's sentence as they come.
import test from 'node:test';
import assert from 'node:assert/strict';
import { flowsHtml } from '../../client/js/render/flows.js';
import { renderMarketsScreen } from '../../client/js/render/markets.js';
import { flowsOf } from '../../client/js/wire/flows.js';
import { flowsViewOf, flowsQueryOf, flowsChoiceOf, FLOWS_FIRST } from '../../client/js/host/flows-view.js';
import { reducers as R } from '../../client/js/reducers/index.js';
import { emptyState } from '../../client/js/data/empty.js';
import { withTable } from '../../client/js/i18n/words.js';
import { EN } from '../../client/js/i18n/en.js';
import { ZH } from '../../client/js/i18n/zh.js';
import {
  flowsAnswer, EASTMONEY_DOWN, usSector, cnSector, cnStock, hkStock, hkMarket, twSector, krMarket, cryptoChain,
} from './helpers/flows.js';

const NOW = Date.parse('2026-12-05T15:00:00.000Z');
const MINUS = '−';
const NONE = '—';
// the tab on `table`'s choices (or `choice`, before any table), its read kept with that status and message
function shown(table, { status = 'ready', message = null, choice = null } = {}) {
  const on = flowsChoiceOf(table ?? choice ?? FLOWS_FIRST);
  const flows = { ...on, read: {} };
  flows.read[flowsQueryOf(flows)] = { status, data: table === null ? null : flowsOf(flowsAnswer(table)).table, at: 1, message };
  return flows;
}
const draw = (table, opts = {}) => flowsHtml(flowsViewOf(shown(table, opts)), opts.open ?? null);
const decode = s => s.replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const textOf = html => decode(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
// the seg a control draws, as its action's [value, pressed] pairs and their words
const segOf = (html, action) => [...html.matchAll(new RegExp(`<button[^>]*data-action="${action}"[^>]*>([^<]*)</button>`, 'g'))]
  .map(m => [m[0].match(/data-value="([^"]*)"/)[1], m[0].match(/aria-pressed="([^"]*)"/)[1], decode(m[1])]);
const lines = html => [...html.matchAll(/<p class="fl-line">([^<]*)<\/p>/g)].map(m => decode(m[1]));
const heads = html => [...html.matchAll(/<th scope="col"[^>]*>([^<]*)<\/th>/g)].map(m => decode(m[1]));
// a body row (or the total) by the name it draws
const rowOf = (html, name) => (html.match(/<tbody>([\s\S]*)<\/tbody>/)?.[1] ?? '').split('</tr>').find(r => r.includes(`<b>${name}</b>`)) ?? '';
const cellsOf = row => [...row.matchAll(/<td class="([^"]*)">([\s\S]*?)<\/td>/g)].map(m => ({ cls: m[1], text: textOf(m[2]) }));
// the tab's HTML without its Region control, drawn open (the pill and its popover name every region)
const outsideRegion = html => html.replace(/<div class="mk-filter">[\s\S]*?<\/div><\/div>/, '');

test('Region is the single-choice pill with its six markets, the one on pressed; its popover lists them, each choosing its region', () => {
  const closed = draw(usSector());
  assert.match(closed, /<button type="button" class="mk-pill" data-action="mkFilter" data-value="region" aria-expanded="false" aria-haspopup="listbox"><span class="mk-pill-k">Region<\/span><span class="mk-pill-v">US<\/span>/);
  assert.doesNotMatch(closed, /mk-pop/, 'closed: no popover');
  const open = draw(usSector(), { open: 'region' });
  const opts = [...open.matchAll(/<button type="button" role="option" class="mk-opt" data-action="flRegion" data-value="([^"]+)" aria-selected="(true|false)"><span>([^<]+)<\/span><\/button>/g)].map(m => [m[1], m[2], m[3]]);
  assert.deepEqual(opts, [['us', 'true', 'US'], ['cn', 'false', 'China A'], ['hk', 'false', 'Hong Kong'], ['tw', 'false', 'Taiwan'], ['kr', 'false', 'Korea'], ['crypto', 'false', 'Crypto']]);
  assert.match(draw(cryptoChain()), /<span class="mk-pill-v">Crypto<\/span>/);
});

test("US: no unit switch and no sort; the window switch of its table's windows; a line for each measure with its own date; its columns", () => {
  const html = draw(usSector());
  assert.deepEqual(segOf(html, 'flUnit'), [], 'one unit: no switch');
  assert.deepEqual(segOf(html, 'flSort'), [], 'no sort on a sector table');
  assert.deepEqual(segOf(html, 'flWindow'), [['1d', 'true', '1 day'], ['5d', 'false', '5 days'], ['20d', 'false', '20 days']]);
  const [creations, estimate] = lines(html);
  assert.equal(lines(html).length, 2);
  assert.match(creations, /^Creations less redemptions: /);
  assert.match(creations, /State Street/);
  assert.match(creations, /2026-12-03/);
  assert.match(estimate, /^Est\. main inflow: Eastmoney's estimate from order sizes/);
  assert.match(estimate, /not money counted in or out/);
  assert.match(estimate, /a different measure from the creations/);
  assert.match(estimate, /2026-12-04/);
  assert.deepEqual(heads(html), ['Sector', 'Change', '1 day', '5 days', '20 days', 'Est. main inflow, 1 day']);
  // a fund's row opens its page on the US stocks line, its ticker under its name; figures in its words
  const xlk = rowOf(html, 'Technology');
  assert.match(xlk, /<button type="button" class="mk-name" data-action="openMarket" data-id="stock:XLK"><span class="mk-nm"><b>Technology<\/b><span class="mk-sub">XLK<\/span><\/span><\/button>/);
  assert.deepEqual(cellsOf(xlk).slice(1).map(c => c.text), [`${MINUS}3.76%`, '+$159M', '+$821M', '+$3.38B', `${MINUS}$3M`]);
});

test('China A, sectors: Sectors pressed beside Stocks; the estimate with its bar right for an inflow and left for an outflow; the lead; the share at 1 day', () => {
  const html = draw(cnSector());
  assert.deepEqual(segOf(html, 'flUnit'), [['sector', 'true', 'Sectors'], ['stock', 'false', 'Stocks']]);
  assert.deepEqual(segOf(html, 'flWindow').map(s => s[2]), ['1 day', '5 days', '10 days']);
  assert.deepEqual(segOf(html, 'flSort'), []);
  assert.deepEqual(heads(html), ['Sector', 'Change', 'Est. main inflow, 1 day', 'Of turnover, 1 day', '5 days', '10 days']);
  const [line] = lines(html);
  assert.equal(lines(html).length, 1);
  assert.match(line, /^Est\. main inflow: Eastmoney's estimate from order sizes/, 'the estimate has one label wherever its line names it');
  assert.match(line, /A vendor's estimate, not money counted in or out/);
  assert.match(line, /2026-12-04/);
  // the largest figure fills its side; an outflow's bar is on the left of the axis, an inflow's on the right
  const top = rowOf(html, '电子');
  assert.match(top, /<span class="fl-half fl-out"><span class="fl-fill" style="width:100%"><\/span><\/span><span class="fl-axis"><\/span><span class="fl-half fl-in"><\/span>/);
  const farm = rowOf(html, '农林牧渔');
  assert.match(farm, /<span class="fl-half fl-out"><\/span><span class="fl-axis"><\/span><span class="fl-half fl-in"><span class="fl-fill" style="width:4.8%"><\/span><\/span>/);
  assert.match(farm, /<span class="mk-sub">Top est\. inflow: 东方海洋<\/span>/);
  assert.doesNotMatch(farm, /data-action="openMarket"/, 'a sector opens no page');
  assert.match(farm, /<span class="mk-who"><span class="mk-nm"><b>农林牧渔<\/b>/);
  assert.deepEqual(cellsOf(farm).slice(1).map(c => [c.cls, c.text]), [['r down', `${MINUS}2.04%`], ['r fl-c-bar up', '+¥996M'], ['r up', '+4.05%'], ['r up', '+¥520M'], ['r down', `${MINUS}¥68M`]]);
});

test("a partial read is the warning line under the table, naming the source by the measure's id: 24 of 31 read", () => {
  const html = draw(cnSector());
  assert.match(html, /<\/table><\/div><\/section><p class="fl-partial">24 of 31 read\. Eastmoney did not answer for the other 7\.<\/p>/);
  // the State Street read of the US funds, ten of eleven: State Street, not the estimate's "Eastmoney · delayed"
  assert.match(draw(usSector({ read: { rows: 10, of: 11, missing: ['XLB'] } })), /<p class="fl-partial">10 of 11 read\. State Street did not answer for the other 1\.<\/p>/);
  assert.match(draw(twSector({ read: { rows: 10, of: 33 } })), /<p class="fl-partial">10 of 33 read\. TWSE did not answer for the other 23\.<\/p>/);
  assert.doesNotMatch(draw(cnSector({ read: { rows: 24, of: 24 } })), /fl-partial/, 'read whole: no line');
  assert.doesNotMatch(draw(cnStock()), /fl-partial/, 'a top list has no count');
});

test('China A, stocks: the sort switch; a share opens its page with its code under its name; a figure not given is an em dash and draws no bar', () => {
  const html = draw(cnStock());
  assert.deepEqual(segOf(html, 'flUnit'), [['sector', 'false', 'Sectors'], ['stock', 'true', 'Stocks']]);
  assert.deepEqual(segOf(html, 'flSort'), [['in', 'true', 'Inflow'], ['out', 'false', 'Outflow']]);
  assert.deepEqual(heads(html)[0], 'Stock');
  const moutai = rowOf(html, '贵州茅台');
  assert.match(moutai, /<button type="button" class="mk-name" data-action="openMarket" data-id="cn:600519"><span class="mk-nm"><b>贵州茅台<\/b><span class="mk-sub">600519<\/span>/);
  assert.equal(cellsOf(moutai).at(-1).text, NONE, '10 days: not given');
  assert.equal(cellsOf(moutai).at(-1).cls, 'r flat');
  // the bar's own figure not given: the dash, the axis, no fill
  const blank = draw(cnStock({ rows: [{ id: '600000', name: '浦发银行', changePct: 0.1, flows: { estimate: { '1d': null, '5d': 1e8, '10d': 2e8, ofTurnover: null } }, opens: { venue: 'china', symbol: '600000' } }, ...cnStock().rows] }));
  const pufa = rowOf(blank, '浦发银行');
  assert.equal(cellsOf(pufa)[2].text, NONE);
  assert.match(pufa, /<span class="fl-axis"><\/span>/);
  assert.doesNotMatch(pufa, /fl-fill/);
  assert.equal(cellsOf(pufa)[3].text, NONE, 'its share not given either');
});

test('Hong Kong: Stocks beside Southbound; one window, so no window switch; the southbound legs say they are counted, not estimated', () => {
  const html = draw(hkStock());
  assert.deepEqual(segOf(html, 'flUnit'), [['stock', 'true', 'Stocks'], ['market', 'false', 'Southbound']]);
  assert.deepEqual(segOf(html, 'flWindow'), [], 'one window: the column says it');
  assert.deepEqual(segOf(html, 'flSort').map(s => s[0]), ['in', 'out']);
  assert.match(rowOf(html, '中国平安'), /data-id="hk:02318"/);
  const south = draw(hkMarket());
  assert.deepEqual(segOf(south, 'flUnit'), [['stock', 'false', 'Stocks'], ['market', 'true', 'Southbound']]);
  assert.deepEqual(segOf(south, 'flSort'), []);
  assert.deepEqual(heads(south), ['Leg', 'Net buying']);
  const [line] = lines(south);
  assert.match(line, /counted by the exchanges, not an estimate/);
  assert.match(line, /2026-12-04/);
  assert.deepEqual(cellsOf(rowOf(south, 'Southbound · Shanghai')).slice(1).map(c => c.text), ['+HK$3.71B']);
});

test("Taiwan: net and the three groups; the total last, its groups' cells empty; the line says the industry totals are summed here", () => {
  const html = draw(twSector());
  assert.deepEqual(heads(html), ['Industry', 'Net', 'Foreign', 'Inv. trusts', 'Dealers']);
  assert.deepEqual(segOf(html, 'flUnit').map(s => s[2]), ['Sectors', 'Stocks']);
  const [line] = lines(html);
  assert.match(line, /Taiwan's industry totals are summed here from TWSE's per-share figures/);
  assert.match(line, /2026-12-04/);
  assert.deepEqual(cellsOf(rowOf(html, '半導體業')).slice(1).map(c => c.text), [`${MINUS}NT$20.73B`, `${MINUS}NT$21.05B`, '+NT$3.92B', `${MINUS}NT$3.59B`]);
  const body = html.match(/<tbody>([\s\S]*)<\/tbody>/)[1];
  assert.ok(body.endsWith('</tr>') && body.lastIndexOf('<tr class="fl-total">') > body.lastIndexOf('<b>半導體業</b>'), 'the total is the last row');
  const total = cellsOf(rowOf(html, 'All listed companies'));
  assert.deepEqual(total.slice(1).map(c => [c.cls, c.text]), [['r down', `${MINUS}NT$36.18B`], ['r', ''], ['r', ''], ['r', '']], 'no group figure in the total: empty, not a dash');
  // the market's notes, as they come
  assert.match(html, /<p class="fl-note">212 of TWSE&#39;s rows are not listed companies with an industry \(ETFs and the like\) and are left out<\/p>/);
});

test("Korea: the three investor types side by side, one figure each; the line says the three do not sum to zero", () => {
  const html = draw(krMarket());
  assert.deepEqual(segOf(html, 'flUnit'), []);
  assert.deepEqual(segOf(html, 'flWindow'), []);
  assert.deepEqual(heads(html), ['Individuals', 'Foreigners', 'Institutions']);
  const body = html.match(/<tbody>([\s\S]*)<\/tbody>/)[1];
  assert.equal(body.match(/<tr>/g).length, 1, 'one row of three figures');
  assert.deepEqual(cellsOf(body).map(c => [c.cls, c.text]), [['r down', `${MINUS}₩414.20B`], ['r down', `${MINUS}₩1,007.90B`], ['r up', '+₩470.60B']]);
  assert.match(lines(html)[0], /The three do not sum to zero/);
});

test('Crypto: each chain in circulation, then each window; all dollar stablecoins last; the line says it is money parked, not buying', () => {
  const html = draw(cryptoChain());
  assert.deepEqual(heads(html), ['Chain', 'In circulation', '1 day', '7 days', '30 days']);
  assert.deepEqual(segOf(html, 'flWindow').map(s => s[2]), ['1 day', '7 days', '30 days']);
  assert.deepEqual(cellsOf(rowOf(html, 'Ethereum')).slice(1).map(c => c.text), ['$128.61B', `${MINUS}$35M`, `${MINUS}$164M`, `${MINUS}$7.68B`]);
  assert.match(html, /<tr class="fl-total"><td class="mk-c-name"><span class="mk-who"><span class="mk-nm"><b>All dollar stablecoins<\/b><\/span><\/span><\/td><td class="r">\$280.00B<\/td>/);
  const [line] = lines(html);
  assert.match(line, /DefiLlama/);
  assert.match(line, /not buying of any coin/);
  assert.match(line, /2026-12-05/);
  assert.match(html, /<p class="fl-note">A window&#39;s change counts only the stablecoins that have a figure at its start\.<\/p>/);
  // a total's window the market withholds is a figure not given: the dash, as on any row (only Taiwan's groups, which a total never has,
  // are empty)
  const total = cellsOf(rowOf(draw(cryptoChain({ total: { name: 'All dollar stablecoins', amount: 280e9, flows: { supply: { '1d': -410e6, '7d': null, '30d': null } } } })), 'All dollar stablecoins'));
  assert.deepEqual(total.slice(1).map(c => [c.cls, c.text]), [['r', '$280.00B'], ['r down', `${MINUS}$410M`], ['r flat', NONE], ['r flat', NONE]]);
});

test('every figure cell is set right; only the name cells are not', () => {
  for (const table of [usSector(), cnSector(), cnStock(), hkStock(), hkMarket(), twSector(), krMarket(), cryptoChain()]) {
    const html = draw(table);
    const cells = [...html.matchAll(/<td class="([^"]*)">/g)].map(m => m[1].split(' '));
    assert.ok(cells.length > 0, table.region);
    for (const c of cells) assert.ok(c.includes('r') !== c.includes('mk-c-name'), `${table.region}/${table.unit}: ${c.join(' ')}`);
    const th = [...html.matchAll(/<th scope="col" class="([^"]*)">/g)].map(m => m[1].split(' '));
    for (const c of th) assert.ok(c.includes('r') !== c.includes('mk-c-name'), `${table.region}/${table.unit} head: ${c.join(' ')}`);
  }
});

test("a failed read with nothing kept: the market's sentence, no table and no line; the page's own when it said none; Loading before any answer", () => {
  const failed = draw(null, { status: 'error', message: EASTMONEY_DOWN, choice: { region: 'cn' } });
  assert.match(failed, /<p class="mk-empty">Eastmoney is not answering: A-share flows cannot be read now<\/p>/);
  assert.doesNotMatch(failed, /<table|fl-line|fl-partial/);
  assert.match(failed, /<span class="mk-pill-v">China A<\/span>/, 'its controls stay, to choose another');
  assert.match(draw(null, { status: 'error', choice: { region: 'cn' } }), /<p class="mk-empty">Flows cannot be read now\.<\/p>/);
  const loading = draw(null, { status: 'loading' });
  assert.match(loading, /<p class="mk-empty">Loading…<\/p>/);
  assert.doesNotMatch(loading, /<table/);
  // a failure over the table kept: the sentence above the lines' table, the table still drawn; the proxy's last read said as such
  const kept = draw(usSector(), { status: 'error', message: EASTMONEY_DOWN });
  assert.match(kept, /<p class="fl-note">Eastmoney is not answering: A-share flows cannot be read now<\/p>[\s\S]*<table/);
  const stale = flowsHtml(flowsViewOf((() => { const f = shown(usSector()); f.read[flowsQueryOf(f)].data.stale = true; return f; })()));
  assert.match(stale, /<p class="fl-note">As of the last read<\/p>/);
  // an answer with no rows
  assert.match(draw(cnStock({ rows: [] })), /<p class="mk-empty">No rows in this table<\/p>/);
});

test("nothing outside the Region control names another market, in either language", () => {
  const tables = { us: usSector(), cn: cnSector(), hk: hkStock(), tw: twSector(), kr: krMarket(), crypto: cryptoChain() };
  for (const table of [EN, ZH]) {
    const words = withTable(table, () => ({
      us: table['markets.region.us'], cn: table['markets.region.cn'], hk: table['markets.region.hk'], tw: table['markets.region.tw'], kr: table['markets.region.kr'], crypto: table['markets.tab.crypto'],
    }));
    for (const [region, t] of [...Object.entries(tables), ['hk', hkMarket()], ['cn', cnStock()]]) {
      const html = withTable(table, () => outsideRegion(draw(t, { open: 'region' })));
      assert.doesNotMatch(html, /mk-opt|mk-pill/, 'the Region control is cut');
      for (const [other, word] of Object.entries(words)) {
        if (other === region) continue;
        assert.ok(!new RegExp(`(?<![A-Za-z])${word}(?![A-Za-z])`).test(textOf(html)), `${region}/${t.unit}: no ${word}`);
      }
    }
  }
});

test("in Chinese: the estimate is 估算 and the southbound line says it is no estimate; the partial line names its source; the words are the table's", () => {
  withTable(ZH, () => {
    const cn = draw(cnSector());
    assert.match(lines(cn)[0], /估算/);
    assert.match(lines(cn)[0], /2026-12-04/);
    assert.match(lines(draw(usSector()))[1], /估算/);
    assert.match(lines(draw(hkMarket()))[0], /不是估算/);
    assert.match(cn, /<p class="fl-partial">读到 31 个中的 24 个。其余 7 个，Eastmoney 没有应答。<\/p>/);
    assert.deepEqual(heads(cn).slice(2, 4), ['主力净流入估算（1 日）', '占成交额（1 日）']);
    assert.deepEqual(segOf(cn, 'flUnit').map(s => s[2]), [ZH['flows.unit.sector'], ZH['flows.unit.stock']]);
    assert.match(lines(draw(twSector()))[0], /TWSE/);
    // the market's notes, as they come
    assert.match(draw(twSector()), /<p class="fl-note">212 of TWSE&#39;s rows/);
    // the estimate's one label on both lines; the lead says it ranks by the estimate
    assert.match(lines(cn)[0], /^主力净流入估算：Eastmoney /);
    assert.match(lines(draw(usSector()))[1], /^主力净流入估算：Eastmoney /);
    assert.match(rowOf(cn, '农林牧渔'), /<span class="mk-sub">估算流入最多：东方海洋<\/span>/);
  });
});

test("a row of a closed set is the page's word by its id, in both languages; any other row keeps the market's name", () => {
  const US = { XLK: ['Technology', '科技'], XLF: ['Financials', '金融'], XLV: ['Health care', '医疗保健'], XLY: ['Consumer discretionary', '可选消费'],
    XLP: ['Consumer staples', '必需消费'], XLE: ['Energy', '能源'], XLI: ['Industrials', '工业'], XLB: ['Materials', '原材料'], XLU: ['Utilities', '公用事业'],
    XLRE: ['Real estate', '房地产'], XLC: ['Communication services', '通信服务'] };
  // the market's names put aside: what is drawn is the page's
  const renamed = t => ({ ...t, rows: t.rows.map(r => ({ ...r, name: `market ${r.id}` })), ...(t.total ? { total: { ...t.total, name: 'market total' } } : {}) });
  for (const [lang, table, i] of [['en', EN, 0], ['zh', ZH, 1]]) {
    withTable(table, () => {
      const us = draw(renamed(usSector()));
      for (const [id, words] of Object.entries(US)) {
        assert.match(us, new RegExp(`data-id="stock:${id}"><span class="mk-nm"><b>${words[i]}</b><span class="mk-sub">${id}</span>`), `${lang} ${id}`);
      }
      assert.deepEqual(heads(draw(renamed(krMarket()))), [['Individuals', 'Foreigners', 'Institutions'], ['个人', '外资', '机构']][i]);
      const legs = draw(renamed(hkMarket()));
      for (const leg of [['Southbound · Shanghai', 'Southbound · Shenzhen'], ['港股通（沪）', '港股通（深）']][i]) assert.match(legs, new RegExp(`<b>${leg}</b>`), `${lang} ${leg}`);
      assert.match(draw(renamed(twSector())), new RegExp(`<tr class="fl-total"><td class="mk-c-name"><span class="mk-who"><span class="mk-nm"><b>${['All listed companies', '全部上市公司'][i]}</b>`));
      assert.match(draw(renamed(cryptoChain())), new RegExp(`<tr class="fl-total"><td class="mk-c-name"><span class="mk-who"><span class="mk-nm"><b>${['All dollar stablecoins', '全部美元稳定币'][i]}</b>`));
      assert.doesNotMatch(us + draw(renamed(krMarket())) + legs, /market /, "none of these rows draws the market's name");
      // an industry, a share and a chain keep theirs
      assert.match(draw(renamed(twSector())), /<b>market 24<\/b>/);
      assert.match(draw(renamed(cnStock())), /<b>market 600519<\/b>/);
      assert.match(draw(renamed(cryptoChain())), /<b>market base<\/b>/);
    });
  }
  // a fund the page does not know: the market's name, escaped, its ticker under it
  const extra = { id: 'XLSR', name: 'Semis <new> & co', changePct: 0.5, flows: { creations: { '1d': 1e6, '5d': 2e6, '20d': 3e6 }, estimate: { '1d': 1e5 } }, opens: { venue: 'cboe', symbol: 'XLSR' } };
  const html = draw(usSector({ rows: [extra, ...usSector().rows] }));
  assert.match(html, /data-id="stock:XLSR"><span class="mk-nm"><b>Semis &lt;new&gt; &amp; co<\/b><span class="mk-sub">XLSR<\/span>/);
});

test("US with Eastmoney down (Review Focus 5): the creations' line alone; the estimate column and Change kept, each a dash; the market's note; no partial line", () => {
  // as the market answers it (market/src/live/flows-source.ts usSectorTable): creations alone, no change, turnover or estimate on a row,
  // and the note saying whose figure was not read
  const rows = usSector().rows.map(({ changePct: _c, turnover: _t, flows: { estimate: _e, ...flows }, ...r }) => ({ ...r, flows }));
  const down = usSector({ measures: [usSector().measures[0]], rows, notes: ["Eastmoney's estimate was not read"] });
  const html = draw(down);
  assert.equal(lines(html).length, 1);
  assert.match(lines(html)[0], /^Creations less redemptions: /);
  assert.deepEqual(heads(html), ['Sector', 'Change', '1 day', '5 days', '20 days', 'Est. main inflow, 1 day']);
  for (const [id, words] of [['XLK', 'Technology'], ['XLF', 'Financials'], ['XLV', 'Health care']]) {
    const cells = cellsOf(rowOf(html, words));
    assert.deepEqual([cells[1], cells.at(-1)], [{ cls: 'r flat', text: NONE }, { cls: 'r flat', text: NONE }], `${id}: change and estimate not given`);
    assert.notEqual(cells[2].text, NONE, `${id}: its creations drawn`);
  }
  assert.doesNotMatch(html, />[^<]*\$0</, 'no figure drawn as 0');
  assert.match(html, /<p class="fl-note">Eastmoney&#39;s estimate was not read<\/p>/);
  assert.doesNotMatch(html, /fl-partial/);
});

test('Markets › Flows on the screen: no search box and no other tab\'s filter, the Region pill alone', () => {
  const on = R.setMarketsTab(R.nav(emptyState(), { screen: 'markets', id: null }), 'flows');
  const st = R.flowsLoaded(on, { query: flowsQueryOf(on.markets.flows), data: flowsOf(flowsAnswer(usSector())).table, at: NOW });
  const html = renderMarketsScreen(st, NOW);
  assert.doesNotMatch(html, /id="mq"|data-action="mkQuery"/, 'no search');
  assert.deepEqual([...html.matchAll(/data-action="mkFilter" data-value="([^"]+)"/g)].map(m => m[1]), ['region'], 'Region alone: no Form, no Source');
  assert.match(html, /data-value="flows" aria-pressed="true">Flows<\/button>/);
  assert.match(html, /<p class="fl-line">Creations less redemptions/);
  assert.doesNotMatch(html, /data-action="mkSort"/, "no other tab's sort");
  // another tab still has its search
  assert.match(renderMarketsScreen(R.setMarketsTab(on, 'crypto'), NOW), /id="mq"/);
  // the Region popover, opened by its pill, is drawn on the screen; a region chosen closes it
  const open = R.openMarketsFilter(st, 'region');
  assert.match(renderMarketsScreen(open, NOW), /<div class="mk-pop" role="listbox" aria-label="Region">/);
  assert.equal(R.setFlowsRegion(open, 'cn').markets.open, null, 'a region chosen closes the popover');
  assert.equal(R.setFlowsRegion(open, 'us').markets.open, null, 'the one it is on closes it too');
  assert.equal(R.setFlowsRegion(st, 'us'), st, 'and with nothing open, the one it is on changes nothing');
});
