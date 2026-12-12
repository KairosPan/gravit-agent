// The flows read's wire (spec 2026-12-05-market-flows §5.1, §5.6): /data/market/flows's answer checked field by field into the table the
// Markets › Flows view draws — over answers in the market's shapes (tests/client/helpers/flows.js, after market/src/live/flows.ts) — and
// the market's tables as the face keeps them, the market's own lists.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { flowsOf, FLOW_REGIONS, FLOW_UNITS, FLOW_WINDOWS, FLOW_MEASURES, flowUnitsOf, flowWindowsOf, isStockTable } from '../../client/js/wire/flows.js';
import {
  flowsAnswer, flowsRefusal, EASTMONEY_DOWN, CN_MISSING, usSector, cnSector, cnStock, hkStock, hkMarket, twSector, krMarket, cryptoChain,
} from './helpers/flows.js';

test('each region\'s answer is its table: the choices, the currency, the measures, the rows and how much was read', () => {
  const tables = { us: usSector(), cn: cnSector(), 'cn stock': cnStock(), hk: hkStock(), 'hk market': hkMarket(), tw: twSector(), kr: krMarket(), crypto: cryptoChain() };
  for (const [name, value] of Object.entries(tables)) {
    const got = flowsOf(flowsAnswer(value));
    assert.equal(got.ok, true, name);
    const t = got.table;
    assert.deepEqual([t.region, t.unit, t.currency, t.window, t.windows, t.sort], [value.region, value.unit, value.currency, value.window, value.windows, value.sort], name);
    assert.deepEqual(t.measures, value.measures, `${name}: each measure as the market gave it`);
    assert.deepEqual(t.rows.map(r => r.id), value.rows.map(r => r.id), `${name}: the rows in the market's order`);
    assert.deepEqual(t.read, { rows: value.read.rows, of: value.read.of, missing: value.read.missing ?? [] }, name);
    assert.deepEqual(t.notes, value.notes, name);
    assert.equal(t.stale, false, name);
  }
});

test("a row keeps its figures by measure and window, its parts, its lead, its amount and the market page it opens; nothing it lacks is made up", () => {
  const raw = usSector().rows.find(r => r.id === 'XLK');
  const us = flowsOf(flowsAnswer(usSector())).table.rows.find(r => r.id === 'XLK');
  assert.deepEqual(us, {
    id: 'XLK', name: 'Technology', sub: null, changePct: -3.76, turnover: 1.2e9, amount: null,
    flows: {
      creations: { '1d': 159e6, '5d': 821e6, '20d': 3379e6, ofTurnover: null, ofAssets: raw.flows.creations.ofAssets },
      estimate: { '1d': -2.7e6, ofTurnover: raw.flows.estimate.ofTurnover, ofAssets: null },
    },
    parts: null, lead: null, opens: { venue: 'cboe', symbol: 'XLK' },
  });
  const cn = flowsOf(flowsAnswer(cnSector())).table.rows.find(r => r.id === 'BK1201');
  assert.deepEqual([cn.name, cn.lead, cn.opens, cn.flows.estimate['1d'], cn.flows.estimate.ofTurnover], ['电子', { id: '688001', name: '长鑫科技' }, null, -20_935_000_000, -3.72]);
  const tw = flowsOf(flowsAnswer(twSector())).table;
  assert.deepEqual(tw.rows[0].parts, { foreign: -3e8, trusts: 21.8e8, dealers: -0.2e8 });
  assert.deepEqual(tw.total, { name: 'All listed companies', amount: null, flows: { institutions: { '1d': -36.18e9, ofTurnover: null, ofAssets: null } } });
  const crypto = flowsOf(flowsAnswer(cryptoChain())).table;
  assert.deepEqual([crypto.rows[0].amount, crypto.total.amount, crypto.total.flows.supply['30d']], [5.02e9, 280e9, -12_571e6]);
  // a figure the source did not give is null, never 0
  assert.equal(flowsOf(flowsAnswer(cnStock())).table.rows[0].flows.estimate['10d'], null);
});

test('an unknown measure id or window is dropped, not drawn', () => {
  const value = cnSector();
  value.measures.push({ id: 'whales', method: 'made up', source: 'Nobody', asOf: '2026-12-04' });
  value.windows.push('3d');
  value.rows[0].flows.whales = { '1d': 5e9 };
  value.rows[0].flows.estimate['3d'] = 7e9;
  const t = flowsOf(flowsAnswer(value)).table;
  assert.deepEqual(t.measures.map(m => m.id), ['estimate']);
  assert.deepEqual(t.windows, ['1d', '5d', '10d']);
  assert.deepEqual(Object.keys(t.rows[0].flows), ['estimate']);
  assert.equal(Object.hasOwn(t.rows[0].flows.estimate, '3d'), false);
  // a figure that is no number is none; a part or a lead of another shape is none
  const odd = twSector();
  odd.rows[0].flows.institutions['1d'] = '-';
  odd.rows[1].parts = 'many';
  const tw = flowsOf(flowsAnswer(odd)).table;
  assert.equal(tw.rows[0].flows.institutions['1d'], null);
  assert.equal(tw.rows[1].parts, null);
});

test("a body that is no table of a region's is no table: a refusal is its message, any other shape none", () => {
  assert.deepEqual(flowsOf(flowsRefusal(EASTMONEY_DOWN)), { ok: false, message: EASTMONEY_DOWN });
  assert.deepEqual(flowsOf({ ok: false, error: 'flows are read for one region: us, cn, hk, tw, kr, crypto' }), { ok: false, message: 'flows are read for one region: us, cn, hk, tw, kr, crypto' });
  for (const body of [undefined, null, 'oops', { ok: true }, { ok: true, value: [] }, { unreachable: 'timeout' },
    flowsAnswer(usSector({ region: 'jp' })), flowsAnswer(usSector({ unit: 'stock' })), flowsAnswer(usSector({ currency: 'EUR' })),
    flowsAnswer(usSector({ window: '30d' })), flowsAnswer(usSector({ rows: 'many' })), flowsAnswer(usSector({ measures: [] }))]) {
    assert.deepEqual(flowsOf(body), { ok: false, message: null }, JSON.stringify(body));
  }
  // a row with no id is not drawn; the rest of the table is
  const value = krMarket();
  value.rows[1].id = '';
  assert.deepEqual(flowsOf(flowsAnswer(value)).table.rows.map(r => r.id), ['individuals', 'institutions']);
});

test("an answer the proxy re-served as kept (the market not answering) is the table as last read, marked stale", () => {
  assert.equal(flowsOf({ ...flowsAnswer(krMarket()), stale: true }).table.stale, true);
});

test("a table that is not a ranking (Korea's investors, Hong Kong's two legs) is read in the market's order whatever its sort says", () => {
  const t = flowsOf(flowsAnswer(krMarket({ sort: 'out' }))).table;
  assert.equal(t.sort, 'in');
  assert.deepEqual(t.rows.map(r => r.id), ['individuals', 'foreigners', 'institutions']);
  assert.equal(flowsOf(flowsAnswer(cnStock({ sort: 'out' }))).table.sort, 'out', 'a stock table keeps its sort');
});

test('the regions, their units and each table\'s windows; a stock table is the one with a sort', () => {
  assert.deepEqual(FLOW_REGIONS, ['us', 'cn', 'hk', 'tw', 'kr', 'crypto']);
  assert.deepEqual(FLOW_REGIONS.map(flowUnitsOf), [['sector'], ['sector', 'stock'], ['stock', 'market'], ['sector', 'stock'], ['market'], ['chain']]);
  assert.deepEqual(flowUnitsOf('jp'), []);
  assert.deepEqual(flowWindowsOf('us', 'sector'), ['1d', '5d', '20d']);
  assert.deepEqual(flowWindowsOf('crypto', 'chain'), ['1d', '7d', '30d']);
  assert.deepEqual(flowWindowsOf('us', 'stock'), []);
  assert.deepEqual(FLOW_MEASURES, ['creations', 'estimate', 'institutions', 'investors', 'southbound', 'supply']);
  assert.deepEqual(Object.keys(FLOW_WINDOWS).filter(key => isStockTable(...key.split('/'))), ['cn/stock', 'hk/stock', 'tw/stock']);
  assert.equal(isStockTable('us', 'stock'), false, 'a unit the region does not have is no table');
});

// the market's own lists (market/src/live/flows.ts), read as text as options-wire.test.js reads OPTION_COINS: the face keeps a copy, so a
// table the market adds or a window it gives up shows here first
test("the regions, units and windows are the market's own (market/src/live/flows.ts)", () => {
  const src = readFileSync(fileURLToPath(new URL('../../../market/src/live/flows.ts', import.meta.url)), 'utf8');
  const quoted = s => [...s.matchAll(/"([^"]+)"/g)].map(x => x[1]);
  const regions = /export const FLOW_REGIONS = \[([^\]]*)\]/.exec(src);
  assert.ok(regions, "the market's FLOW_REGIONS line");
  assert.deepEqual(FLOW_REGIONS, quoted(regions[1]));
  const units = /export const FLOW_UNITS[^=]*= \{([^}]*)\}/.exec(src);
  assert.ok(units, "the market's FLOW_UNITS");
  assert.deepEqual(FLOW_UNITS, Object.fromEntries([...units[1].matchAll(/(\w+): \[([^\]]*)\]/g)].map(m => [m[1], quoted(m[2])])));
  const windows = /export const FLOW_WINDOWS[^=]*= \{([^}]*)\}/.exec(src);
  assert.ok(windows, "the market's FLOW_WINDOWS");
  assert.deepEqual(FLOW_WINDOWS, Object.fromEntries([...windows[1].matchAll(/"(\w+\/\w+)": \[([^\]]*)\]/g)].map(m => [m[1], quoted(m[2])])));
  const measures = /export type FlowMeasureId = ([^;]*);/.exec(src);
  assert.ok(measures, "the market's FlowMeasureId");
  assert.deepEqual(FLOW_MEASURES, quoted(measures[1]));
  assert.deepEqual(CN_MISSING.length, 7);
});
