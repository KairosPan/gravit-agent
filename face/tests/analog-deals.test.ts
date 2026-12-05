import test from "node:test";
import assert from "node:assert/strict";
import { GONE_WORDS, dealCounts, dealsOf, dependentIn, isDealsKind } from "../plugins/analog/lib/deals.mjs";
import { orderWithDeals } from "../plugins/analog/lib/event-summary.mjs";

const row = (over: Record<string, unknown>) => ({ id: "x", symbol: "AAA", label: "acquirer", group: "g", date: "2020-04-10", day0: "2020-04-10", state: "measured", measure: { changes: [{ k: 0, r: -0.1, x: -0.1 }] }, ...over });
const goneRow = (over: Record<string, unknown>) => row({ symbol: null, label: "B (target)", gone: true, state: "unmeasured", day0: null, measure: null, words: GONE_WORDS, ...over });

test("deals are numbered by first appearance, with their sides and coverage", () => {
  const deals = dealsOf([
    row({ deal: "A–B", symbol: "AAA" }), goneRow({ deal: "A–B" }),
    row({ deal: "C–D", symbol: "CCC" }), row({ deal: "C–D", symbol: "DDD" }), row({ deal: "C–D", symbol: "CCC", date: "2020-05-01", day0: "2020-05-01" }),
    goneRow({ deal: "E–F", label: "E" }), row({ deal: "E–F", symbol: "FFF", state: "unmeasured", measure: null }),
    row({ symbol: "ZZZ" }),
  ]);
  assert.deepEqual(deals.map((d) => [d.n, d.name, d.coverage, d.sides.map((s) => `${s.name}:${s.measured}`)]), [
    [1, "A–B", "some", ["AAA:true", "B (target):false"]],
    [2, "C–D", "all", ["CCC:true", "DDD:true"]],
    [3, "E–F", "none", ["E:false", "FFF:false"]],
  ]);
  assert.deepEqual(dealCounts(deals), { asked: 3, all: 1, some: 1, none: 1 });
  assert.deepEqual(dealCounts(dealsOf([row({})])), { asked: 0, all: 0, some: 0, none: 0 });
});

test("rows of one deal are dependent only when two of them are measured", () => {
  assert.equal(dependentIn([row({ deal: "A–B" }), goneRow({ deal: "A–B" })]), false);
  assert.equal(dependentIn([row({ deal: "A–B" }), row({ deal: "A–B", symbol: "BBB" })]), true);
  assert.equal(dependentIn([row({ deal: "A–B" }), row({ deal: "C–D" }), row({})]), false);
});

test("a deal's rows stay together by day 0; deals come before loose rows; staged and unstaged rows mix", () => {
  const cases = [
    row({ id: "loose-up", symbol: "ZZZ", measure: { changes: [{ k: 0, r: 0.2, x: 0.2 }] } }),
    row({ id: "b-late", deal: "C–D", symbol: "CCC", stage: "vote", date: "2020-06-01", day0: "2020-06-01" }),
    row({ id: "a-1", deal: "A–B" }),
    row({ id: "b-early", deal: "C–D", symbol: "DDD", date: "2020-05-01", day0: "2020-05-04" }),
    goneRow({ id: "a-gone", deal: "A–B", date: "2020-04-10" }),
    row({ id: "loose-down", symbol: "YYY", measure: { changes: [{ k: 0, r: -0.3, x: -0.3 }] } }),
  ];
  assert.deepEqual(orderWithDeals(cases, "benchmark").map((c) => c.id), ["b-early", "b-late", "a-1", "a-gone", "loose-down", "loose-up"]);
});

test("a view is of the deals kind when it holds deals, a gone row or the other side", () => {
  assert.equal(isDealsKind({ cases: [row({})], query: null }), false);
  assert.equal(isDealsKind({ cases: [row({})], query: null, deals: [] }), true);
  assert.equal(isDealsKind({ cases: [goneRow({})], query: null }), true);
  assert.equal(isDealsKind({ cases: [row({})], query: { symbol: "AAA", anchors: [], also: { symbol: "BBB", anchors: [] } } }), true);
});
