// The market's flows answers in its shapes (market/src/live/flows.ts FlowTable, as /data/market/flows passes /api/flows on: `{ ok: true,
// value: <table> }`; a refusal `{ ok: false, refusal }`), small and hand-made from the canvas' figures (docs/superpowers/specs/
// 2026-12-05-flows-backtests-canvas FlowsCN, FlowsOthers) and the market's fixtures' (market/test/fixtures/flows/): one table a region, two
// for China A and Hong Kong. Money is a plain number in the table's currency; a figure a source did not give is null.

const B = 1e9, M = 1e6, YI = 1e8;
const METHOD = {
  estimate: "Main net inflow: Eastmoney's estimate from order sizes (large and extra-large orders, buys less sells). An estimate, not money counted in or out; other vendors' figures differ.",
  creations: "Creations less redemptions: the change in the fund's shares outstanding times its NAV, from the issuer's daily file, a day behind.",
  institutions: "Net buying by the three institutional groups (foreign investors, investment trusts, dealers): TWSE's daily table of shares for each stock, valued at its close and summed by TWSE's industry code. The sum is this market's own.",
  investors: "Net buying by investor type for the whole KOSPI, as Naver gives it from the exchange. The three do not sum to zero: other entities are not in Naver's answer.",
  southbound: "Net buying of Hong Kong shares from the mainland through Stock Connect, by leg, as Eastmoney's data centre gives it from the exchanges.",
  supply: "Dollar stablecoins in circulation on the chain and their change, each token counted at one dollar: money parked on a chain, not buying of any coin.",
};
const SOURCE = { estimate: 'Eastmoney · delayed', creations: 'State Street', institutions: 'TWSE', investors: 'Naver', southbound: 'Eastmoney', supply: 'DefiLlama' };
const measure = (id, asOf) => ({ id, method: METHOD[id], source: SOURCE[id], asOf });

/** An answer as the proxy passes it on. */
export const flowsAnswer = table => ({ ok: true, value: table });
/** A refusal as the proxy passes it on (a 409 the app's getJson carries on the error it rejects with). */
export const flowsRefusal = (message, venue = 'Eastmoney') => ({ ok: false, refusal: { code: 'E_VENUE_UNREACHABLE', venue, message } });
export const EASTMONEY_DOWN = 'Eastmoney is not answering: A-share flows cannot be read now';

// the eleven Select Sector SPDRs on 2026-12-04 (FlowsOthers): change %, creations at 1, 5 and 20 days ($M, through 12-03), Eastmoney's
// estimate ($M, 12-04); in the order the market sorts them at 1d
const US_FUNDS = [
  ['XLF', 'Financials', -0.27, 263, -563, -256, -77.1],
  ['XLY', 'Consumer discretionary', -0.68, 248, 951, 990, -4.5],
  ['XLK', 'Technology', -3.76, 159, 821, 3379, -2.7],
  ['XLB', 'Materials', 0.75, 63, 127, -203, 21.9],
  ['XLI', 'Industrials', -0.96, 43, -3, -145, 24.5],
  ['XLU', 'Utilities', -0.54, 33, 45, -653, 30.1],
  ['XLRE', 'Real estate', 1.07, 7, 5, -49, -1.1],
  ['XLC', 'Communication services', -0.55, -5, -154, -396, 10.4],
  ['XLE', 'Energy', 0.13, -25, 207, -1815, 6.7],
  ['XLP', 'Consumer staples', 1.0, -83, 190, 810, 0.3],
  ['XLV', 'Health care', 1.57, -110, -94, -1748, 19.3],
];
/** US › Sectors at 1d: State Street's creations, sorted by them, and Eastmoney's estimate beside them. */
export function usSector(over = {}) {
  const rows = US_FUNDS.map(([id, name, changePct, d1, d5, d20, est]) => ({
    id, name, changePct, turnover: 1.2 * B,
    flows: {
      creations: { '1d': d1 * M, '5d': d5 * M, '20d': d20 * M, ofAssets: Math.round(d1 / 400 * 10_000) / 10_000 },
      estimate: { '1d': est * M, ofTurnover: Math.round(est / 12 * 100) / 100 },
    },
    opens: { venue: 'cboe', symbol: id },
  }));
  return {
    region: 'us', unit: 'sector', currency: 'USD', window: '1d', windows: ['1d', '5d', '20d'], sort: 'in',
    measures: [measure('creations', '2026-12-03'), measure('estimate', '2026-12-04')], rows, read: { rows: 11, of: 11 }, notes: [], ...over,
  };
}

// China A's level-one industries on 2026-12-04 (FlowsCN, and twelve more): board, name, change %, the estimate at 1, 5 and 10 days
// (亿 yuan), its share of turnover (%), the board's lead share; the 24 read in the order the market sorts them at 1d
const CN_BOARDS = [
  ['BK0433', '农林牧渔', -2.04, 9.96, 5.2, -0.68, 4.05, ['002086', '东方海洋']],
  ['BK0456', '家用电器', -2.78, 9.78, -15.63, -13.37, 2.49, ['600839', '四川长虹']],
  ['BK0438', '食品饮料', -1.39, 7.59, 17.41, 18.35, 1.83, ['600519', '贵州茅台']],
  ['BK1283', '银行', 0.4, 4.71, -18.73, -39.13, 1.1, ['601288', '农业银行']],
  ['BK1202', '房地产', -3.39, 1.24, 12.0, 11.89, 0.85, ['600895', '张江高科']],
  ['BK0479', '钢铁', -1.1, 0.82, -2.4, -6.1, 0.61, ['600019', '宝钢股份']],
  ['BK0436', '纺织服饰', -2.2, 0.41, -1.3, 0.9, 0.38, ['002563', '森马服饰']],
  ['BK1212', '轻工制造', -3.0, -0.37, -4.8, -7.7, -0.31, ['603899', '晨光股份']],
  ['BK1216', '医药生物', -1.8, -1.15, 6.2, 14.3, -0.21, ['600276', '恒瑞医药']],
  ['BK0427', '公用事业', -0.9, -2.6, -3.1, 4.4, -0.66, ['600900', '长江电力']],
  ['BK1210', '交通运输', -1.2, -3.9, -8.8, -12.5, -0.97, ['601919', '中远海控']],
  ['BK1213', '商贸零售', -2.9, -5.2, -11.6, -9.9, -1.84, ['600655', '豫园股份']],
  ['BK1214', '社会服务', -3.3, -7.75, -6.4, -3.2, -2.9, ['601888', '中国中免']],
  ['BK1208', '建筑材料', -3.6, -9.3, -15.2, -18.8, -3.4, ['600585', '海螺水泥']],
  ['BK1209', '建筑装饰', -2.5, -12.4, -20.1, -26.0, -2.7, ['601668', '中国建筑']],
  ['BK1204', '国防军工', -4.1, -16.8, -35.5, -12.2, -3.1, ['600760', '中航沈飞']],
  ['BK1207', '计算机', -4.4, -21.5, -60.3, 22.4, -2.2, ['002230', '科大讯飞']],
  ['BK0486', '传媒', -4.71, -29.07, -82.24, -68.75, -6.22, ['000681', '视觉中国']],
  ['BK1206', '基础化工', -5.41, -69.3, -33.12, -38.07, -6.3, ['002324', '普利特']],
  ['BK0478', '有色金属', -5.13, -71.98, -28.83, 18.29, -8.8, ['002578', '闽发铝业']],
  ['BK1200', '电力设备', -4.86, -73.08, -101.25, -124.41, -6.63, ['002298', '中电鑫龙']],
  ['BK1205', '机械设备', -4.61, -80.64, -19.96, 58.84, -4.91, ['002164', '宁波东力']],
  ['BK1215', '通信', -4.78, -115.78, -212.13, 40.62, -6.64, ['300570', '太辰光']],
  ['BK1201', '电子', -4.8, -209.35, -247.19, 156.03, -3.72, ['688001', '长鑫科技']],
];
/** The seven industries Eastmoney did not answer for in the probe (the canvas' "24 of 31"). */
export const CN_MISSING = ['汽车', '非银金融', '煤炭', '石油石化', '环保', '美容护理', '综合'];
/** China A › Sectors at 1d: 24 of the 31 read. */
export function cnSector(over = {}) {
  const rows = CN_BOARDS.map(([id, name, changePct, d1, d5, d10, share, [leadId, leadName]]) => ({
    id, name, changePct, turnover: 80 * B,
    flows: { estimate: { '1d': d1 * YI, '5d': d5 * YI, '10d': d10 * YI, ofTurnover: share } },
    lead: { id: leadId, name: leadName },
  }));
  return {
    region: 'cn', unit: 'sector', currency: 'CNY', window: '1d', windows: ['1d', '5d', '10d'], sort: 'in',
    measures: [measure('estimate', '2026-12-04')], rows, read: { rows: 24, of: 31, missing: [...CN_MISSING] }, notes: [], ...over,
  };
}
/** China A › Stocks at 1d, the largest inflow first: a top list has no count (`of: null`). */
export function cnStock(over = {}) {
  const share = (id, name, changePct, d1, d5, d10, ofTurnover) => ({
    id, name, changePct, turnover: 5 * B, flows: { estimate: { '1d': d1, '5d': d5, '10d': d10, ofTurnover } }, opens: { venue: 'china', symbol: id },
  });
  return {
    region: 'cn', unit: 'stock', currency: 'CNY', window: '1d', windows: ['1d', '5d', '10d'], sort: 'in',
    measures: [measure('estimate', '2026-12-04')],
    rows: [share('600519', '贵州茅台', -1.2, 1.31 * B, 2.4 * B, null, 9.8), share('300750', '宁德时代', 0.8, 742 * M, -1.1 * B, 3.02 * B, 4.1), share('601288', '农业银行', 0.5, 388 * M, 1.6 * B, 2.2 * B, 6.3)],
    read: { rows: 3, of: null }, notes: [], ...over,
  };
}

// Hong Kong's main board on 2026-12-04 (FlowsOthers): code, name, change %, the estimate (HK$M), its share of turnover (%)
const HK_SHARES = [
  ['02318', '中国平安', -1.63, 262.7, 16.7],
  ['09961', '携程集团-S', -3.55, 224.9, 7.53],
  ['02513', '智谱', 2.72, 191.1, 1.63],
  ['00992', '联想集团', 0.05, 162.3, 4.19],
  ['01211', '比亚迪股份', -1.88, 152.9, 6.39],
  ['09618', '京东集团-SW', 0.15, 145.7, 5.68],
];
/** Hong Kong › Stocks at 1d (its one window), the largest inflow first. */
export function hkStock(over = {}) {
  return {
    region: 'hk', unit: 'stock', currency: 'HKD', window: '1d', windows: ['1d'], sort: 'in', measures: [measure('estimate', '2026-12-04')],
    rows: HK_SHARES.map(([id, name, changePct, main, ofTurnover]) => ({
      id, name, changePct, turnover: 2 * B, flows: { estimate: { '1d': main * M, ofTurnover } }, opens: { venue: 'hk', symbol: id },
    })),
    read: { rows: 6, of: null }, notes: [], ...over,
  };
}
/** Hong Kong › Southbound: Stock Connect's two legs on 2026-12-04, `netBuyAmt` × 10,000 (market/test/fixtures/flows/README.md). */
export function hkMarket(over = {}) {
  return {
    region: 'hk', unit: 'market', currency: 'HKD', window: '1d', windows: ['1d'], sort: 'in', measures: [measure('southbound', '2026-12-04')],
    rows: [
      { id: 'southbound-sh', name: 'Southbound · Shanghai', flows: { southbound: { '1d': 3_710_908_200 } } },
      { id: 'southbound-sz', name: 'Southbound · Shenzhen', flows: { southbound: { '1d': 70_070_100 } } },
    ],
    read: { rows: 2, of: 2 }, notes: [], ...over,
  };
}

// Taiwan's industries on 2026-12-04 (FlowsOthers): code, TWSE's name, net, foreign, investment trusts, dealers (亿 NT$)
const TW_INDUSTRIES = [
  ['05', '電機機械', 18.5, -3.0, 21.8, -0.2],
  ['30', '資訊服務業', 7.9, 7.6, 0.0, 0.4],
  ['27', '通信網路業', 6.3, 10.5, -2.4, -1.8],
  ['36', '數位雲端', 3.6, 3.8, 0.0, -0.2],
  ['03', '塑膠工業', -11.1, -6.4, -0.4, -4.2],
  ['17', '金融保險業', -12.8, -42.2, 30.7, -1.3],
  ['25', '電腦及週邊設備業', -17.9, -6.8, -7.0, -4.1],
  ['26', '光電業', -25.1, -20.9, -0.4, -3.8],
  ['28', '電子零組件業', -101.2, -98.8, 0.5, -2.9],
  ['24', '半導體業', -207.3, -210.5, 39.2, -35.9],
];
/** Taiwan › Sectors: the three groups' net buying by TWSE's industry, and all listed companies' as the total. */
export function twSector(over = {}) {
  return {
    region: 'tw', unit: 'sector', currency: 'TWD', window: '1d', windows: ['1d'], sort: 'in', measures: [measure('institutions', '2026-12-04')],
    rows: TW_INDUSTRIES.map(([id, name, net, foreign, trusts, dealers]) => ({
      id, name, turnover: 30 * B, flows: { institutions: { '1d': net * YI } }, parts: { foreign: foreign * YI, trusts: trusts * YI, dealers: dealers * YI },
    })),
    total: { name: 'All listed companies', flows: { institutions: { '1d': -36.18 * B } } },
    read: { rows: 10, of: 10 }, notes: ["212 of TWSE's rows are not listed companies with an industry (ETFs and the like) and are left out"], ...over,
  };
}
/** Korea › Market: KOSPI's net buying by investor type on 2026-12-04, in Naver's order. */
export function krMarket(over = {}) {
  return {
    region: 'kr', unit: 'market', currency: 'KRW', window: '1d', windows: ['1d'], sort: 'in', measures: [measure('investors', '2026-12-04')],
    rows: [
      { id: 'individuals', name: 'Individuals', flows: { investors: { '1d': -414.2 * B } } },
      { id: 'foreigners', name: 'Foreigners', flows: { investors: { '1d': -1_007.9 * B } } },
      { id: 'institutions', name: 'Institutions', flows: { investors: { '1d': 470.6 * B } } },
    ],
    read: { rows: 3, of: 3 }, notes: [], ...over,
  };
}
// the chains with the most dollar stablecoins on 2026-12-05 (FlowsOthers): name, in circulation ($B), the change at 1, 7 and 30 days ($M)
const CHAINS = [
  ['Base', 5.02, 41, 238, -162],
  ['Tron', 92.51, 12, -21, -1594],
  ['Ethereum', 128.61, -35, -164, -7677],
  ['Hyperliquid L1', 5.78, -60, -147, -923],
  ['BSC', 13.65, -88, -153, -457],
  ['Solana', 12.42, -240, -879, -2212],
];
/** Crypto › Chains at 1d: each chain's dollar stablecoins and their change, and all of them as the total. */
export function cryptoChain(over = {}) {
  return {
    region: 'crypto', unit: 'chain', currency: 'USD', window: '1d', windows: ['1d', '7d', '30d'], sort: 'in', measures: [measure('supply', '2026-12-05')],
    rows: CHAINS.map(([name, amount, d1, d7, d30]) => ({
      id: name.toLowerCase().replace(/\s+/g, '-'), name, amount: amount * B, flows: { supply: { '1d': d1 * M, '7d': d7 * M, '30d': d30 * M } },
    })),
    total: { name: 'All dollar stablecoins', amount: 280 * B, flows: { supply: { '1d': -410 * M, '7d': -1_714 * M, '30d': -12_571 * M } } },
    read: { rows: 6, of: 6 }, notes: ["A window's change counts only the stablecoins that have a figure at its start."], ...over,
  };
}
