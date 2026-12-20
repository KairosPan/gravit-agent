# Flows fixtures

Each reply was read once from its source, without a key, on 2026-12-05 (a Saturday: every figure is the close of 2026-12-04, or
2026-12-03 for State Street). Tests read these files and never the network. Plan `2026-12-05-market-flows`, Task 1.

| File | Source | What was cut |
|---|---|---|
| `em-boards-p1.json` … `em-boards-p5.json` | Eastmoney `push2delay.eastmoney.com/api/qt/clist/get?fs=m:90+t:2&fid=f12&po=0&pz=100&pn=1…5&fields=f12,f14,f6` | nothing: all 496 industry boards, three levels mixed |
| `em-cn-sectors.json` | Eastmoney `…/api/qt/ulist.np/get?secids=90.BK0433,…` (the 31 below) `&fields=f2,f3,f6,f12,f14,f62,f184,f164,f174,f204,f205,f124` | nothing |
| `em-hk-flow.json` | Eastmoney `clist`, `fs=m:128+t:3`, `fid=f62`, `pz=20`, `fields=f12,f14,f2,f3,f6,f62,f184,f124` | nothing |
| `em-us-sector-etfs.json` | Eastmoney `ulist.np`, `secids=107.XLK,…,107.SPY`, `fields=f2,f3,f6,f12,f14,f62,f184,f164,f174,f124` | nothing |
| `em-southbound.json` | Eastmoney's data centre `datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_MUTUAL_QUOTA…` | nothing |
| `tw-t86.json` | TWSE `www.twse.com.tw/rwd/zh/fund/T86?date=20261204&selectType=ALLBUT0999&response=json` | nothing |
| `tw-day-all.json` | TWSE `openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL` | nothing |
| `tw-companies.json` | TWSE `openapi.twse.com.tw/v1/opendata/t187ap03_L` | every row kept, only the keys `公司代號`, `公司簡稱`, `產業別` |
| `kr-kospi-trend.json` | Naver `m.stock.naver.com/api/index/KOSPI/trend` | nothing |
| `us-ssga-xlc.xlsx` | State Street `www.ssga.com/library-content/products/fund-data/etfs/us/navhist-us-en-xlc.xlsx` (the `/us/en/intermediary/library-content/…` form answers 301 to it) | nothing (the whole file) |
| `crypto-stablecoins.json` | DefiLlama `stablecoins.llama.fi/stablecoins?includePrices=false` | the 40 largest `peggedUSD` assets and two `peggedVAR` ones; of each, `symbol`, `pegType`, `chainCirculating` |

## What the reads settled

**China A's 31 level-one industries** (`CN_LEVEL_ONE`), each name found exactly once among the 496 boards:

农林牧渔 BK0433 · 基础化工 BK1206 · 钢铁 BK0479 · 有色金属 BK0478 · 电子 BK1201 · 家用电器 BK0456 · 食品饮料 BK0438 · 纺织服饰 BK0436 ·
轻工制造 BK1212 · 医药生物 BK1216 · 公用事业 BK0427 · 交通运输 BK1210 · 房地产 BK1202 · 商贸零售 BK1213 · 社会服务 BK1214 · 综合 BK1217 ·
建筑材料 BK1208 · 建筑装饰 BK1209 · 电力设备 BK1200 · 国防军工 BK1204 · 计算机 BK1207 · 传媒 BK0486 · 通信 BK1215 · 银行 BK1283 ·
非银金融 BK1203 · 汽车 BK1211 · 机械设备 BK1205 · 煤炭 BK0437 · 石油石化 BK0464 · 环保 BK0728 · 美容护理 BK1035

**Hong Kong's windows: `1d` alone.** Nothing has confirmed `f164` and `f174` (the 5- and 10-day figures) for a Hong Kong
share, so its table carries `1d` alone; they are not known to fail. The two stock pages asked with them (China A's and Hong
Kong's) answered 502 three times on 2026-12-05, but later that day Eastmoney's `clist` endpoint answered 502 to every ask: the
same list without those two fields, and the plain list by turnover that the Markets region tables use, while `ulist.np` on the
same host answered. The 502s were most likely the endpoint's, not the fields' (every ask of the endpoint that day answered
502, with or without the fields). A live check of `f164` and `f174` for a Hong Kong share is
owed on a day `clist` answers. `em-hk-flow.json` (the earlier probe, without them) is the Hong Kong stock fixture. There is no
China A stock fixture: its parser is the same `clist` row, and its test builds on `em-hk-flow.json`'s shape and on the URL asked.

**`hk/market` ships.** `em-southbound.json`'s `netBuyAmt` is in ten-thousands of Hong Kong dollars: for 2026-12-04 it gives
371,090.82 (Shanghai leg) and 7,007.01 (Shenzhen leg), and HKEX's own daily statistics for that day
(`www.hkex.com.hk/eng/csm/DailyStat/data_tab_daily_20261204e.js`, read once) give buy less sell turnover of HK$3,710.90 million
and HK$70.07 million. So a leg's figure is `netBuyAmt × 10,000`, in HKD. The two northbound rows are 0.0 and are not drawn.
`dayAmtThreshold` (4,200,000) is the leg's daily quota and is not a flow.
