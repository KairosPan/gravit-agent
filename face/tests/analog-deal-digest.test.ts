import test from "node:test";
import assert from "node:assert/strict";
import { eventsDigest } from "../plugins/analog/lib/event-digest.mjs";
import { DEAL_SENTENCES, dealsDigest, viewDigest } from "../plugins/analog/lib/deal-digest.mjs";
import { DIGEST_DEALS_MAX } from "../plugins/analog/lib/format.mjs";
import { scanEvents } from "../plugins/analog/lib/event-scan.mjs";
import { createBarsKeep } from "../plugins/analog/lib/bars.mjs";
import { AnalogError } from "../plugins/analog/lib/errors.mjs";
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

test("a deals view no cut can fit is refused, naming its own bound", async () => {
  // forty deals of one row each: forty number lines of a clipped text never leave, and do not fit 4,096 bytes
  const events = Array.from({ length: 40 }, (_, i) => ev({ deal: `${"并".repeat(46)}${String(i).padStart(2, "0")}`, date: dateAt(60 + i) }));
  const view = await scan(events);
  assert.throws(() => dealsDigest(view), (e: unknown) => e instanceof AnalogError && e.code === "INTERNAL" &&
    e.message === "INTERNAL the answer does not fit the 4,096 bytes a digest of deals may hold; name fewer deals in one call and call again");
});

test("a deal that lost its one row says 1 row in the view", async () => {
  const events = Array.from({ length: 20 }, (_, i) => ev({ deal: `${"并".repeat(46)}${String(i).padStart(2, "0")}`, stage: "阶".repeat(48), label: "购".repeat(80), date: dateAt(60 + i) }));
  const text = dealsDigest(await scan(events));
  assert.ok(Buffer.byteLength(text) <= DIGEST_DEALS_MAX, String(Buffer.byteLength(text)));
  const lines = text.split("\n");
  assert.ok(lines.some((l) => l.endsWith(" (every listed side measured) · 1 row in the view")), text);
  assert.ok(!text.includes("1 rows"), text);
});
