---
name: flows-guide
description: Load for a question about where money moved in a market (fund flows, 资金流向, a sector's or a share's net inflow, southbound buying, the institutions' net buying, stablecoins by chain) — what each region's measure in market_flows counts, the rules for saying it, and how the answer reads.
---

# Flows guide (neutral mechanics)

`mcp__market__market_flows` reads one region's table a call, in that region's own published measure: `region` (us,
cn, hk, tw, kr, crypto), `unit`, `window`, `sort` (`in` or `out`) and `limit` (a stock table's rows, 30 unless asked,
at most 100). The rows are sorted by the first of `measures` at `window` (Korea's three types and the two southbound
legs keep their own order); each measure carries its `method`, its `source` and its `asOf`. Money is a plain number
in the table's `currency`; a figure the source did not give is null, never 0. The full table is on Markets › Flows.

## The measures

- **`estimate`** (Eastmoney, delayed). Main net inflow: large and extra-large orders, buys less sells, a vendor's model
  of order sizes. It counts no money in or out, and other vendors' figures differ. It comes from delayed quotes and
  moves through the session. China A `sector` (the 31 level-one industries, each with `lead`, its share with the
  largest inflow) and `stock`: 1d, 5d, 10d (a share's 5d or 10d may be null). Hong Kong `stock`: `1d` only. In the
  US table it is the second column, 1d. `ofTurnover` is one session's share of turnover, whatever `window`.
- **`creations`** (State Street). Creations less redemptions of the 11 sector funds: the change in shares
  outstanding times NAV, from the issuer's daily file, a day behind. It leaves out the funds' own trading on the
  exchange. US `sector`: 1d, 5d, 20d; `ofAssets` is the asked window's sum as a percent of the fund's assets.
- **`institutions`** (TWSE). Net buying by foreign investors, investment trusts and dealers (`parts`). TWSE publishes
  each stock's net shares bought; each is valued at its close and the industry totals are summed here, by TWSE's
  industry code; ETFs and companies with no close or no figure are left out, and the notes count them. It is the
  day's table, out after the close: until TWSE publishes it, the read refuses and names the date. Taiwan `sector`
  and `stock`: `1d` only.
- **`investors`** (Naver). Net buying by individuals, foreigners and institutions for the whole KOSPI; the three do
  not sum to zero, since other entities are not in the answer. Kept at most a minute in the session. Korea `market`:
  `1d` only.
- **`southbound`** (Eastmoney's data centre, from the exchanges). Net buying of Hong Kong shares from the mainland
  through Stock Connect, by leg (Shanghai, Shenzhen), in HKD: counted by the exchanges, not an estimate. Kept at most
  a minute in the session. Hong Kong `market`: `1d` only.
- **`supply`** (DefiLlama). Dollar stablecoins in circulation (`amount`, each token counted at one dollar) on the 12
  chains holding the most, and their change, with the total of every chain: money parked on a chain, not buying of
  any coin. DefiLlama stamps no date, so `asOf` is the day it was read, in UTC. A window counts only the coins that
  have a figure at its start; where too much of a chain's supply has none, that window is null and a note says why.
  Crypto `chain`: 1d, 7d, 30d.

## Rules

- Say the measure's method and its `asOf` date in your own sentence, in the user's language; never paste `method`.
- The `estimate` is a model of order sizes, not money counted: call it an estimate every time.
- One market at a time: never compare, sum or rank figures of two markets, and never convert one market's money
  into another's currency. When a second market is asked, open its answer by saying its measure differs from the
  first's.
- When `read.missing` is not empty, say what was not read. Repeat the table's `notes` that change what a figure
  means: what was left out, a window not given, a column whose source did not answer.
- A flow is a reading of what happened, never a forecast and never a reason to trade. Say nothing of where a price
  goes next.

## A longer piece

A worker's report may add several windows side by side, or a market's sectors against its own index's day (the
index read with `mcp__market__market_explore` or `mcp__market__market_candles`). It never adds a cross-market total,
and never tells a "main force" story as fact: the estimate sorts orders by size and knows nothing of who placed them.

## How an answer reads

A sentence or two; then a pipe table of the few rows that matter, three columns at most (the phone gets the same
text); then the measure in a sentence: what it counts, whose it is, as of when. Point to Markets › Flows for the
full table.
