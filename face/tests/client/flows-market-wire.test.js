// A real Market answer through the client's wire: the Market's own flows source (market/src/live/flows-source.ts), built on fake source
// modules as market/test/unit/flows-source.test.ts builds it, makes each region's table; the table goes out as the route answers it and
// the proxy passes it on (`{ ok: true, value }`, through JSON), and the client's `flowsOf` (client/js/wire/flows.js) reads it. Every field
// the page draws survives, as the Market wrote it: nothing here is hand-made in the client's shapes. It imports market/src as the
// account's tests do, and as account-stream.test.js imports src/*.ts; a TypeScript test could not (the face's typecheck, which reads every
// library's declarations, would then read the market's dependencies'). No host is asked: the modules are fakes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { isRefusal } from '../../../market/src/core/errors.ts';
import { emUnavailable } from '../../../market/src/live/eastmoney.ts';
import { flowsSource } from '../../../market/src/live/flows-source.ts';
import { US_SECTOR_FUNDS } from '../../../market/src/live/flows-us.ts';
import { flowsOf } from '../../client/js/wire/flows.js';

/** a Friday, inside China A's session */
const FRI = Date.parse('2026-12-04T02:00:00Z');

// ---- the parts the fake modules answer, in the modules' shapes ----------------------------------------------------------------------
/** ten of the eleven funds read (XLC's file missing), XLK's 20d withheld for a split */
const FUNDS = new Map(US_SECTOR_FUNDS.slice(0, 10).map((f, i) => [f.ticker, {
  asOf: '2026-12-03', nav: 100 + i, assets: (i + 1) * 1e10, d1: i === 3 ? null : (i - 4) * 1e6, d5: (i - 6) * 1e7, d20: i === 0 ? null : i * 1e8,
  ...(i === 0 ? { split: { on: '2026-11-20', windows: ['20d'] } } : {}),
}]));
const ESTIMATES = {
  asOf: '2026-12-04',
  estimates: new Map(US_SECTOR_FUNDS.slice(0, 10).map((f, i) => [f.ticker, { main: (5 - i) * 1e6, share: i === 2 ? null : 5 - i, changePct: i / 10, turnover: (i + 1) * 1e8 }])),
};
const CN_SECTORS = {
  asOf: '2026-12-04', of: 31, missing: ['综合'],
  rows: [
    { id: 'BK1201', name: '电子', changePct: -1.5, turnover: 4.2e11, lead: { id: '688001', name: '长鑫科技' },
      flows: { estimate: { '1d': -2.0935e10, '5d': 3e9, '10d': null, ofTurnover: -3.72 } } },
    { id: 'BK0479', name: '钢铁', changePct: null, turnover: null, flows: { estimate: { '1d': null, '5d': null, '10d': 1e9, ofTurnover: null } } },
    { id: 'BK0478', name: '有色金属', changePct: 0.8, turnover: 9e10, flows: { estimate: { '1d': 9.96e8, '5d': -1e8, '10d': -3e9, ofTurnover: 0.4 } } },
  ],
};
const SHARES = {
  asOf: '2026-12-04', of: null, missing: [],
  rows: [
    { id: '000001', name: '平安银行', changePct: null, turnover: null, flows: { estimate: { '1d': null, '5d': null, '10d': null, ofTurnover: null } }, opens: { venue: 'china', symbol: '000001' } },
    { id: '600519', name: '贵州茅台', changePct: -1.2, turnover: 5.2e9, flows: { estimate: { '1d': -3.12e8, '5d': -8e8, '10d': null, ofTurnover: -6 } }, opens: { venue: 'china', symbol: '600519' } },
    { id: '300750', name: '宁德时代', changePct: 3.4, turnover: 1.1e9, flows: { estimate: { '1d': 4.5e7, '5d': 9e7, '10d': 1.2e8, ofTurnover: 4.1 } }, opens: { venue: 'china', symbol: '300750' } },
  ],
};
const SOUTHBOUND = {
  asOf: '2026-12-04', of: 2, missing: [],
  rows: [
    { id: 'southbound-sh', name: 'Southbound · Shanghai', flows: { southbound: { '1d': 3_710_908_200 } } },
    { id: 'southbound-sz', name: 'Southbound · Shenzhen', flows: { southbound: { '1d': 70_070_100 } } },
  ],
};
const TW_SECTORS = {
  asOf: '2026-12-04', of: 33, missing: ['其他業'],
  total: { name: 'All listed companies', flows: { institutions: { '1d': -36.18e9 } } },
  notes: ["272 of TWSE's rows are not listed companies with an industry (ETFs and the like) and are left out"],
  rows: [
    { id: '24', name: '半導體業', turnover: 3.1e11, flows: { institutions: { '1d': -2.5e10 } }, parts: { foreign: -3e10, trusts: 4e9, dealers: 1e9 } },
    { id: '01', name: '水泥工業', turnover: null, flows: { institutions: { '1d': 2e8 } }, parts: { foreign: 1.5e8, trusts: 0, dealers: 5e7 } },
  ],
};
const KR = {
  asOf: '2026-12-04', of: 3, missing: [],
  rows: [
    { id: 'individuals', name: 'Individuals', flows: { investors: { '1d': -4.142e11 } } },
    { id: 'foreigners', name: 'Foreigners', flows: { investors: { '1d': -1.0079e12 } } },
    { id: 'institutions', name: 'Institutions', flows: { investors: { '1d': 4.706e11 } } },
  ],
};
const CHAINS = {
  asOf: '2026-12-05', of: 2, missing: [],
  total: { name: 'All dollar stablecoins', amount: 2.8e11, flows: { supply: { '1d': 1e8, '7d': 2e9, '30d': -1.2571e10 } } },
  notes: ["Tempo's 30d change is not given: 26% of its supply has no figure a month before",
    "A window's change counts only the stablecoins that have a figure at its start, for Ethereum and All dollar stablecoins"],
  rows: [
    { id: 'ethereum', name: 'Ethereum', amount: 1.6e11, flows: { supply: { '1d': 5e7, '7d': -1e9, '30d': 3e9 } } },
    { id: 'tempo', name: 'Tempo', amount: 5.02e9, flows: { supply: { '1d': -2e7, '7d': 2e9, '30d': null } } },
  ],
};

/** the Market's flows source over fake modules (as the Market's own test builds it) and a fixed clock */
function source({ cnSectors = async () => CN_SECTORS } = {}) {
  return flowsSource({
    eastmoney: { cnSectors, cnStocks: async () => SHARES, hkStocks: async () => SHARES, usEstimates: async () => ESTIMATES, southbound: async () => SOUTHBOUND },
    us: { funds: async () => ({ got: FUNDS, missing: ['XLC'] }) },
    tw: { sectors: async () => TW_SECTORS, stocks: async () => TW_SECTORS },
    kr: { market: async () => KR },
    crypto: { chains: async () => CHAINS },
    clock: () => FRI,
    waitMs: 1_000,
  });
}
const ask = a => ({ sort: 'in', limit: 30, ...a });
const table = v => { if (isRefusal(v)) throw new Error(`refused: ${v.message}`); return v; };
/** a body as the route answers it and the proxy passes it on (JSON, both ways), read by the client */
const onTheWire = body => flowsOf(JSON.parse(JSON.stringify(body)));

/** a Market table read by the client: every field it carries, as the Market wrote it; a figure not given null, never 0 */
function survives(t, label) {
  const got = onTheWire({ ok: true, value: t });
  assert.equal(got.ok, true, label);
  const w = got.table;
  assert.deepEqual([w.region, w.unit, w.currency, w.window, w.windows, w.sort], [t.region, t.unit, t.currency, t.window, t.windows, t.sort], label);
  assert.deepEqual(w.measures, t.measures, `${label}: each measure's id, sentence, source and date`);
  assert.deepEqual(w.rows.map(r => r.id), t.rows.map(r => r.id), `${label}: the rows in the Market's order`);
  t.rows.forEach((r, i) => {
    const c = w.rows[i];
    const at = `${label} ${r.id}`;
    assert.deepEqual([c.name, c.sub, c.changePct, c.turnover, c.amount], [r.name, r.sub ?? null, r.changePct ?? null, r.turnover ?? null, r.amount ?? null], at);
    assert.deepEqual([c.parts, c.lead, c.opens], [r.parts ?? null, r.lead ?? null, r.opens ?? null], at);
    assert.deepEqual(Object.keys(c.flows), Object.keys(r.flows), at);
    for (const [id, figures] of Object.entries(r.flows)) {
      for (const [k, v] of Object.entries(figures)) assert.equal(c.flows[id][k], v, `${at} ${id} ${k}`);
    }
  });
  if (t.total) {
    assert.deepEqual([w.total?.name, w.total?.amount], [t.total.name, t.total.amount ?? null], `${label}: the total`);
    for (const [id, figures] of Object.entries(t.total.flows)) {
      for (const [k, v] of Object.entries(figures)) assert.equal(w.total.flows[id][k], v, `${label} total ${id} ${k}`);
    }
  } else assert.equal(w.total, null, label);
  assert.deepEqual(w.read, { rows: t.read.rows, of: t.read.of, missing: t.read.missing ?? [] }, `${label}: what was read`);
  assert.deepEqual(w.notes, t.notes, `${label}: the Market's notes, as they are`);
  assert.equal(w.stale, false, label);
}

test("each region's table the Market makes reaches the page whole: the choices, the measures, every row's figures, the total, what was read, the notes", async () => {
  const s = source();
  const asks = [
    ['us', ask({ region: 'us', unit: 'sector', window: '20d' })],
    ['cn', ask({ region: 'cn', unit: 'sector', window: '5d', sort: 'out' })],
    ['cn stock', ask({ region: 'cn', unit: 'stock', window: '10d', sort: 'out', limit: 2 })],
    ['hk stock', ask({ region: 'hk', unit: 'stock' })],
    ['hk market', ask({ region: 'hk', unit: 'market', sort: 'out' })],
    ['tw', ask({ region: 'tw', unit: 'sector' })],
    ['kr', ask({ region: 'kr', unit: 'market' })],
    ['crypto', ask({ region: 'crypto', unit: 'chain', window: '30d' })],
  ];
  for (const [label, a] of asks) survives(table(await s.table(a)), label);
});

test("the Market's own words reach the page as written: the US table's note, a fund missing by its sector, a figure not given", async () => {
  const w = onTheWire({ ok: true, value: table(await source().table(ask({ region: 'us', unit: 'sector' }))) }).table;
  assert.deepEqual(w.notes, ["XLK's shares were split on 2026-11-20: its 20d figure is not given"]);
  assert.deepEqual(w.read, { rows: 10, of: 11, missing: ['Communication services'] });
  // a share of turnover Eastmoney did not give is null on the page, never 0
  const xle = w.rows.find(r => r.id === 'XLE');
  assert.deepEqual([xle.flows.estimate['1d'], xle.flows.estimate.ofTurnover], [3e6, null]);
});

test("a Market refusal reaches the page as its sentence, and the Market's kept refusal is the same sentence", async () => {
  const s = source({ cnSectors: async () => emUnavailable() });
  for (let i = 0; i < 2; i++) {
    const r = await s.table(ask({ region: 'cn', unit: 'sector' }));
    assert.equal(isRefusal(r), true);
    const got = onTheWire({ ok: false, refusal: { code: r.code, venue: r.venue, message: r.message } });
    assert.deepEqual([got.ok, got.message], [false, 'Eastmoney is not answering: A-share flows cannot be read now']);
  }
});
