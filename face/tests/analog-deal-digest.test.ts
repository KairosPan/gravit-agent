import test from "node:test";
import assert from "node:assert/strict";
import { eventsDigest } from "../plugins/analog/lib/event-digest.mjs";
import { DEAL_SENTENCES, dealsDigest, viewDigest } from "../plugins/analog/lib/deal-digest.mjs";
import { DIGEST_DEALS_MAX } from "../plugins/analog/lib/format.mjs";
import { scanEvents } from "../plugins/analog/lib/event-scan.mjs";
import { createBarsKeep } from "../plugins/analog/lib/bars.mjs";
import { AnalogError, refuse } from "../plugins/analog/lib/errors.mjs";
import { EVENT, EVENT_MARKET, dateAt, fakeMarket } from "./analog-fixtures.ts";

const A = "https://example.com/a";
const ev = (over: Record<string, unknown> = {}) => ({ symbol: "EVT", label: "A", group: "one holder", date: "2020-04-10", timing: "pre", source: A, verified: false, ...over });
const keep = () => createBarsKeep({ ask: fakeMarket({ EVT: { bars: EVENT }, TGT: { bars: EVENT }, SPY: { bars: EVENT_MARKET } }).ask });
const scan = (events: unknown[], query?: unknown, more: object = {}) => scanEvents({ title: "Deals under one holder", events, query, keep: keep(), ...more }).then((v) => ({ ...v, id: "an-20261204-0a1b2c3d" }));

test("a list of deals: coverage first, every deal by its number, both symbols on an anchor's line", async () => {
  const view = await scan(
    [ev({ deal: "A–B 2020", label: "A (acquirer)" }), ev({ symbol: undefined, gone: true, deal: "A–B 2020", label: "B (target)" }),
     ev({ symbol: "TGT", deal: "C–D 2020", label: "C", date: dateAt(120) }), ev({ deal: "C–D 2020", label: "D", date: dateAt(120) })],
    { symbol: "EVT", also: "TGT", anchors: [{ label: "talks reported", date: "2020-04-10", timing: "pre" }] });
  const text = viewDigest(view);
  assert.equal(text, dealsDigest(view), "a deals-kind view is handed to the deals digest");
  const lines = text.split("\n");
  assert.equal(lines[0], "measured 3 of 4 rows (1 unmeasured) · 2 deals: 1 with every listed side measured, 1 with some, 0 with none · 0 verified, 4 unverified · view an-20261204-0a1b2c3d");
  assert.ok(lines.some((l) => l.startsWith("talks reported 2020-04-10 pre → day 0 2020-04-10: EVT day 0 ") && l.includes(" | TGT day 0 ")), text);
  assert.ok(lines.includes("1 A–B 2020 (some sides measured)") && lines.includes("2 C–D 2020 (every listed side measured)"), text);
  assert.ok(lines.includes("  B (target): gone"));
  assert.ok(lines.includes("gone, never measured: B (target)"));
  assert.ok(lines.includes("deals, in the view's order:"), text);
  assert.ok(lines.some((l) => l === "one holder  3  one deal has several rows: no median"), text);
  assert.ok(text.endsWith(DEAL_SENTENCES));
  assert.ok(Buffer.byteLength(text) <= DIGEST_DEALS_MAX);
});

test("a view of today's kind is not touched: 2,048 bytes and today's sentences", async () => {
  const view = await scan([ev()]);
  const text = viewDigest(view);
  assert.equal(text, eventsDigest(view), "a view of today's kind keeps today's digest");
  assert.ok(text.startsWith("measured 1 of 1 events (0 unmeasured)"));
  assert.ok(text.endsWith("No lookahead guard: never evidence for a trade.") && text.includes("so the list leans favourable"));
});

test("the other side alone, with no deal, keeps the events' sentences and names no deals", async () => {
  const text = viewDigest(await scan([ev()], { symbol: "EVT", also: "TGT", anchors: [{ label: "x", date: "2020-04-10", timing: "pre" }] }));
  assert.ok(!text.split("\n")[0].includes("deals:") && text.includes("so the list leans favourable") && text.includes(" | TGT "));
});

test("at the limits it fits 4,096 bytes and still names all twenty deals by number", async () => {
  const name = (i: number) => `${"并".repeat(46)}${String(i).padStart(2, "0")}`;            // 48 characters
  const events = Array.from({ length: 20 }, (_, i) => [
    ev({ deal: name(i), stage: "阶".repeat(48), label: "购".repeat(80), note: "注".repeat(160), date: dateAt(60 + i) }),
    ev({ symbol: "TGT", deal: name(i), stage: "阶".repeat(48), label: "标".repeat(80), note: "注".repeat(160), date: dateAt(60 + i) }),
  ]).flat();
  const anchors = [0, 1, 2].map((j) => ({ label: "锚".repeat(80), date: dateAt(100 + j), timing: "pre" }));
  const text = viewDigest(await scan(events, { symbol: "EVT", also: "TGT", anchors }, { horizons: [0, 1, 5, 20, 60, 70] }));
  assert.ok(Buffer.byteLength(text) <= DIGEST_DEALS_MAX, String(Buffer.byteLength(text)));
  const lines = text.split("\n");
  for (let n = 1; n <= 20; n++) assert.ok(lines.some((l) => l.startsWith(`${n} `)), `deal ${n} is named`);
  assert.ok(text.endsWith(DEAL_SENTENCES));
});

test("a benchmark read short is said after the anchors' lines, as the event digest says it", async () => {
  const view = await scanEvents({
    title: "t", events: [ev({ deal: "A–B 2020", label: "A" }), ev({ symbol: "TGT", deal: "A–B 2020", label: "B", date: dateAt(120) })],
    query: { symbol: "EVT", anchors: [{ label: "x", date: "2020-04-10", timing: "pre" }] },
    keep: createBarsKeep({ ask: fakeMarket({ EVT: { bars: EVENT }, TGT: { bars: EVENT }, SPY: { bars: EVENT_MARKET.slice(30), source: "Cboe · SPY" } }).ask }),
  });
  const lines = dealsDigest({ ...view, id: "an-20261204-0a1b2c3d" }).split("\n");
  const at = lines.indexOf(`SPY's bars start ${dateAt(30)} (Cboe · SPY): events before it have nothing to compare with`);
  assert.ok(at > 0 && lines[at - 1].startsWith("EVT x 2020-04-10 pre") && lines[at + 1].startsWith("group  n  "), lines.join("\n"));
});

test("forty one-row deals of 48 characters, with the other side and three anchors, fit and are all named", async () => {
  // step 6: every number line drops its coverage and reads `<n> <deal text>`, so forty clipped texts fit
  const events = Array.from({ length: 40 }, (_, i) => ev({ deal: `${"并".repeat(46)}${String(i).padStart(2, "0")}`, date: dateAt(60 + i) }));
  const anchors = [0, 1, 2].map((j) => ({ label: "锚".repeat(80), date: dateAt(100 + j), timing: "pre" }));
  const text = dealsDigest(await scan(events, { symbol: "EVT", also: "TGT", anchors }));
  assert.ok(Buffer.byteLength(text) <= DIGEST_DEALS_MAX, String(Buffer.byteLength(text)));
  const lines = text.split("\n");
  for (let n = 1; n <= 40; n++) assert.ok(lines.some((l) => l.startsWith(`${n} ${"并".repeat(16)}…`)), `deal ${n} is named`);
});

test("the deals digest's group row says how many cases a median is over, as the event digest's does", async () => {
  const dates = [...Array.from({ length: 8 }, (_, i) => dateAt(92 + i)), ...Array.from({ length: 6 }, (_, i) => dateAt(120 + i))];
  const view = await scan(dates.map((date, i) => ev({ deal: `D${i}`, date })));
  const row = dealsDigest(view).split("\n").find((l) => l.startsWith("one holder  "))!;
  const fields = row.split("  ");
  assert.equal(fields[1], "14");
  assert.doesNotMatch(fields[2]!, / of /, row);
  assert.match(fields[6]!, / of 8$/, row);
});

test("the deals refusal names its own bound and what to change", () => {
  const e = refuse.dealsDigestOverBound();
  assert.ok(e instanceof AnalogError && e.code === "INTERNAL");
  assert.equal(e.message, "INTERNAL the answer does not fit the 4,096 bytes a digest of deals may hold; shorten the deal texts, or name fewer deals in one call, and call again");
});

test("a deal that lost its one row says 1 row in the view", async () => {
  const events = Array.from({ length: 20 }, (_, i) => ev({ deal: `${"并".repeat(46)}${String(i).padStart(2, "0")}`, stage: "阶".repeat(48), label: "购".repeat(80), date: dateAt(60 + i) }));
  const text = dealsDigest(await scan(events));
  assert.ok(Buffer.byteLength(text) <= DIGEST_DEALS_MAX, String(Buffer.byteLength(text)));
  const lines = text.split("\n");
  assert.ok(lines.some((l) => l.endsWith(" (every listed side measured) · 1 row in the view")), text);
  assert.ok(!text.includes("1 rows"), text);
});

test("a deal's rows and the cases without a deal, as the model reads them", async () => {
  const view = await scan([
    ev({ deal: "A–B 2020", stage: "offer", label: "A (acquirer)", note: "talks first reported", date: dateAt(110) }),
    ev({ symbol: "TGT", gone: true, deal: "A–B 2020", stage: "offer", label: "B (target)", date: dateAt(110) }),
    ev({ symbol: "NOPE", deal: "C–D", label: "C", date: dateAt(120) }),
    ev({ symbol: "TGT", label: "loose one", date: dateAt(110), group: "other" }),
  ]);
  const lines = dealsDigest(view).split("\n");
  const at = lines.indexOf("deals, in the view's order:");
  assert.deepEqual(lines.slice(at, at + 9), [
    "deals, in the view's order:",
    "1 A–B 2020 (some sides measured)",
    "  EVT 2020-04-20 offer A (acquirer): day 0 0.0%; +1 0.0%; +5 0.0%; +20 +4.3%; +60 +2.3% · quiet · unverified · note: talks first reported",
    "  B (target): gone",
    "2 C–D (no side measured)",
    "  NOPE 2020-04-30 C: unmeasured",
    "cases without a deal:",
    "other: TGT 2020-04-20 loose one day 0 0.0%; +1 0.0%; +5 0.0%; +20 +4.3%; +60 +2.3% · quiet · unverified",
    "unmeasured, Nasdaq keeps no daily bars of …: NOPE",
  ]);
  // a gone row is named by its label, even when it gave the ticker it last traded under
  assert.equal(lines[at + 9], "gone, never measured: B (target)");
});

test("a deal that lost two rows says 2 rows in the view", async () => {
  const name = (i: number) => `${"并".repeat(46)}${String(i).padStart(2, "0")}`;
  const events = Array.from({ length: 20 }, (_, i) => [
    ev({ deal: name(i), label: "购".repeat(80), note: "注".repeat(160), date: dateAt(60 + i) }),
    ev({ symbol: "TGT", deal: name(i), label: "标".repeat(80), note: "注".repeat(160), date: dateAt(60 + i) }),
  ]).flat();
  const text = dealsDigest(await scan(events));
  assert.ok(Buffer.byteLength(text) <= DIGEST_DEALS_MAX, String(Buffer.byteLength(text)));
  assert.ok(text.split("\n").some((l) => l.endsWith(" · 2 rows in the view")), text);
});

/** A fixed-seed PRNG (mulberry32): the same views on every run. */
function prng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test("over 200 seeded views a deals digest fits 4,096 bytes and names every deal, or is the deals refusal", async () => {
  const random = prng(20261205);
  const int = (lo: number, hi: number) => lo + Math.floor(random() * (hi - lo + 1));
  const pick = <T,>(list: readonly T[]) => list[int(0, list.length - 1)];
  const CHARS = ["a", "B", "z", " ", "-", "并", "购", "标", "阶", "注"];
  /** a text that starts with a letter, of 1 to `max` characters mixing ASCII and Chinese */
  const text = (max: number) => `x${Array.from({ length: int(0, max - 1) }, () => pick(CHARS)).join("")}`.trim();
  const HORIZONS = [0, 1, 2, 5, 10, 20, 60, 120];
  let fitted = 0;
  let refused = 0;
  for (let v = 0; v < 200; v++) {
    const rowsN = int(1, 40);
    const dealsN = int(1, Math.min(20, rowsN));
    const names = Array.from({ length: dealsN }, (_, d) => `${text(44)}${String(d).padStart(2, "0")}`.slice(-48));
    const groups = Array.from({ length: int(1, 4) }, () => text(24));
    const events = Array.from({ length: rowsN }, (_, i) => {
      const gone = random() < 0.2;
      const deal = i < dealsN ? names[i] : random() < 0.8 ? pick(names) : undefined;
      return ev({
        symbol: gone && random() < 0.5 ? undefined : pick(["EVT", "TGT"]),
        ...(gone ? { gone: true } : {}),
        ...(deal === undefined ? {} : { deal, ...(random() < 0.5 ? { stage: `${text(44)}${i}` } : {}) }),
        label: text(80), group: pick(groups), date: dateAt(40 + i), note: random() < 0.5 ? text(160) : undefined,
      });
    });
    const horizons = HORIZONS.filter(() => random() < 0.5).slice(0, 6);
    const anchors = Array.from({ length: int(1, 3) }, (_, j) => ({ label: text(80), date: dateAt(100 + j), timing: "pre" }));
    const query = random() < 0.5 ? { symbol: "EVT", ...(random() < 0.5 ? { also: "TGT" } : {}), anchors } : undefined;
    const view = await scan(events, query, horizons.length === 0 ? {} : { horizons });
    try {
      const digest = dealsDigest(view);
      assert.ok(Buffer.byteLength(digest) <= DIGEST_DEALS_MAX, `view ${v}: ${Buffer.byteLength(digest)} bytes`);
      const lines = digest.split("\n");
      for (let n = 1; n <= dealsN; n++) assert.ok(lines.some((l) => l.startsWith(`${n} `)), `view ${v}: deal ${n} is named`);
      fitted++;
    } catch (e) {
      if (!(e instanceof AnalogError && e.code === "INTERNAL" && e.message === refuse.dealsDigestOverBound().message)) throw e;
      refused++;
    }
  }
  assert.equal(fitted + refused, 200);
});
