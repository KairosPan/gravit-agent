// The one place the scan's own view meets the page's code: a view with two deals (one with a gone side, one with both
// sides at one stage) and the present deal's other side, scanned on synthetic bars, stored as JSON, then modelled and
// drawn by the client as the face draws it.
import test from "node:test";
import assert from "node:assert/strict";
import { scanEvents } from "../plugins/analog/lib/event-scan.mjs";
import { createBarsKeep } from "../plugins/analog/lib/bars.mjs";
import { EVENT, EVENT_MARKET, dateAt, fakeMarket } from "./analog-fixtures.ts";
import { eventTableOf } from "../client/js/host/event-table.js";
import { eventTableHtml } from "../client/js/render/event-table.js";

const A = "https://example.com/a";
const ev = (over: Record<string, unknown> = {}) => ({ symbol: "EVT", label: "A", group: "one holder", date: "2020-04-10", timing: "pre", source: A, verified: false, ...over });

test("a scanned view with deals is drawn as blocks, a gone line, both present symbols, its counts and no median", async () => {
  const scanned = await scanEvents({
    title: "Deals under one holder",
    events: [
      ev({ deal: "A–B 2020", label: "A (acquirer)" }),
      ev({ symbol: undefined, gone: true, deal: "A–B 2020", label: "B (target)" }),
      ev({ deal: "C–D 2020", stage: "offer", label: "C", date: dateAt(120) }),
      ev({ symbol: "TGT", deal: "C–D 2020", stage: "offer", label: "D", date: dateAt(120) }),
    ],
    query: { symbol: "EVT", also: "TGT", anchors: [{ label: "talks reported", date: "2020-04-10", timing: "pre" }] },
    keep: createBarsKeep({ ask: fakeMarket({ EVT: { bars: EVENT }, TGT: { bars: EVENT }, SPY: { bars: EVENT_MARKET } }).ask }),
  });
  const view = JSON.parse(JSON.stringify({ ...scanned, id: "an-20261205-0a1b2c3d" }));
  const table: any = eventTableOf(view.id, view);
  const [group] = table.groups;
  assert.deepEqual(group.blocks.map((b: any) => [b.n, b.deal, b.stage, b.lines.map((l: any) => [l.symbol, l.gone, l.measured])]), [
    [1, "A–B 2020", null, [["EVT", false, true], ["", true, false]]],
    [2, "C–D 2020", "offer", [["EVT", false, true], ["TGT", false, true]]],
  ]);
  assert.equal(group.dependent, true);
  assert.deepEqual(table.presentSymbols, ["EVT", "TGT"]);
  assert.equal(table.dealName, null);

  const html: string = eventTableHtml({ status: "loaded", view }, view.id);
  assert.match(html, /<div class="et-counts">2 deals: 1 with every listed side measured, 1 with some, 0 with none<\/div>/);
  assert.match(html, /<span class="et-n">1<\/span><span class="et-label">A–B 2020<\/span>/);
  assert.match(html, /<span class="et-n">2<\/span><span class="et-label">C–D 2020<\/span><span class="et-stage">offer<\/span>/);
  assert.match(html, /class="et-line unmeasured".*B \(target\).*No longer trades: no bars to measure/s);
  assert.match(html, /This time · EVT and TGT/);
  assert.match(html, /<div class="et-few">One deal has several rows here: no median<\/div>/);
});
