// face/plugins/analog/lib/deal-digest.mjs
/**
 * The digest of an event view of the deals kind (it holds deals, a `gone` row or the present deal's other side,
 * `query.also`), at most 4,096 bytes, and the choice between it and the event digest (`viewDigest`): a view of any
 * other kind gets `eventsDigest`, unchanged. The lines, in order:
 *
 *   measured M of N rows (U unmeasured) · D deals: A with every listed side measured, S with some, X with none ·
 *     V verified, W unverified · view <id>        (the deals part only when the view holds a deal; `1 deal:` alone)
 *   the title
 *   the measurement line, as the event digest writes it
 *   one line per anchor: with `also`, `<label> <date> <timing> → day 0 <day0>: EVT <figures> | TGT <figures>`, a side
 *     unmeasured as `TGT unmeasured (<words>)`; without it, the event digest's anchor line
 *   where the benchmark's bars start when they were read short, as the event digest says it
 *   the header, then one row per group and `all`, a dependent summary as `<name>  <n>  one deal has several rows: no
 *     median`
 *   `deals, in the view's order:`, then each deal's number line `<n> <deal text> (<coverage>)` and its rows in the
 *     view's order: a measured row `  <SYM> <day0> <stage> <label>: <figures>` with the extras the event digest's case
 *     line writes (its note included), a row unmeasured for another reason `  <SYM> <date> <stage> <label>:
 *     unmeasured`, a gone row `  <label>: gone`
 *   `cases without a deal:` and their case lines, as the event digest writes them, only when there are any
 *   `unmeasured, <reason>: <names>` per reason over the unmeasured rows that are not gone
 *   `gone, never measured: <labels>`, each a gone row's label
 *   what the flags mean (while a row shown carries one), the price sentence under `price`
 *   `DEAL_SENTENCES` when the view holds a deal, else the event digest's sentences.
 *
 * While the text is over the bound, in turn: (1) every note goes; (2) row lines leave one at a time from the end of
 * the list (the lines of the cases without a deal first, then the last deal's last row; a deal's number line never
 * leaves), and a deal that lost rows ends its number line with ` · N rows in the view`, N its rows in the view (the
 * cases without a deal say it on their own line); (3) the anchors take their short form (first and last horizon);
 * (4) texts are clipped by code point with `…`: the title to 20, an anchor's label to 12, a group's name to 8, a deal's
 * text to 16, a gone name to 12, words and the benchmark's source to 80; (5) each reason line and the gone line give
 * a count instead of names; (6) every deal's number line loses its coverage and its rows note and reads `<n> <deal
 * text>`. Then rows come back from the first deal on while they fit. A text still over the bound is refused
 * (`INTERNAL`: shorten the deal texts, or name fewer deals). No line names a side to take. The view is not changed.
 */
import { DIGEST_DEALS_MAX } from "./format.mjs";
import {
  EVENT_SENTENCES, FLAGS, PRICE_SENTENCE, anchorLine, byReason, caseLine, clip, eventsDigest, figures, groupRow,
  header, measurementLine,
} from "./event-digest.mjs";
import { isDealsKind } from "./deals.mjs";
import { refuse } from "./errors.mjs";

/** @typedef {import("./event-scan.mjs").EventsView} EventsView */
/** @typedef {import("./event-scan.mjs").EventCase} EventCase */
/** @typedef {import("./event-scan.mjs").Anchor} Anchor */
/** @typedef {import("./event-scan.mjs").AlsoRead} AlsoRead */
/** @typedef {import("./event-summary.mjs").EventSummary} EventSummary */
/** @typedef {import("./event-summary.mjs").Against} Against */
/** @typedef {import("./events.mjs").Measure} Measure */

/** The sentences a digest of a view that holds a deal ends with. */
export const DEAL_SENTENCES =
  "A company that was bought no longer trades and cannot be measured, so the measured targets come mostly from deals that broke. " +
  "These are the deals one search found, not every such deal, and an unverified date was not checked against a source. " +
  "No lookahead guard: never evidence for a trade.";
/** What clipping leaves of each text, in characters (step 4). */
const CLIP = { title: 20, anchor: 12, group: 8, deal: 16, gone: 12, words: 80 };
/** A row's label is cut to this many characters, as the event digest's case line cuts it. */
const LABEL_MAX = 40;
/** A deal's coverage as its number line says it. */
const COVERED = { all: "every listed side measured", some: "some sides measured", none: "no side measured" };

/** @param {number} n */
const rows = (n) => (n === 1 ? "1 row" : `${n} rows`);

/**
 * The digest of a stored event view of the deals kind.
 * @param {EventsView & { id: string }} view
 * @returns {string}
 */
export function dealsDigest(view) {
  const { coverage: c, query: q, parameters: p } = view;
  const against = p.against;
  const deals = view.deals ?? [];
  const counts = c.deals;
  const first = `measured ${c.measured} of ${c.asked} rows (${c.unmeasured.length} unmeasured) · ` +
    (counts === undefined ? "" : `${counts.asked} ${counts.asked === 1 ? "deal" : "deals"}: ${counts.all} with every ` +
      `listed side measured, ${counts.some} with some, ${counts.none} with none · `) +
    `${c.verified} verified, ${c.unverified} unverified` +
    (c.unopened > 0 ? `, ${c.unopened} marked verified without an opened source` : "") +
    ` · view ${view.id}${c.deadline ? " · stopped at the deadline" : ""}`;

  /** The list of row lines, in the order shown: each deal's rows, then the measured cases without a deal. */
  const list = [
    ...deals.flatMap((d, j) => view.cases.filter((k) => k.deal === d.name).map((k) => ({ deal: j, k }))),
    ...view.cases.filter((k) => k.deal === undefined && k.state === "measured" && k.measure !== null).map((k) => ({ deal: -1, k })),
  ];
  const loose = list.filter((r) => r.deal === -1).length;
  const unmeasured = view.cases.filter((k) => k.state === "unmeasured" && k.gone !== true);
  const reasons = byReason(unmeasured);
  const gone = view.cases.filter((k) => k.gone === true);
  const columns = header(p.horizons);

  let notes = true;
  /** How many row lines are shown, from the start of the list (step 2). */
  let kept = list.length;
  let short = false;
  let clipped = false;
  let counted = false;
  let bare = false;

  const compose = () => {
    /** @param {string} text @param {number} max */
    const cut = (text, max) => (clipped ? clip(text, max) : text);
    /** @param {Measure} m */
    const ends = (m) => (short && m.changes.length > 1 ? { ...m, changes: [m.changes[0], m.changes[m.changes.length - 1]] } : m);
    /** @param {string} symbol @param {Anchor} x @param {string | null} day0 */
    const side = (symbol, x, day0) => {
      if (x.state !== "measured" || x.measure === null) return `${symbol} unmeasured (${cut(String(x.words), CLIP.words)})`;
      return `${symbol}${x.day0 === day0 ? "" : ` (day 0 ${x.day0})`} ${figures(ends(x.measure), against)}`;
    };
    /** @param {NonNullable<EventsView["query"]>} r @param {AlsoRead} also @param {Anchor} a @param {Anchor | undefined} b */
    const pair = (r, also, a, b) => {
      const head = `${cut(a.label, CLIP.anchor)} ${a.date} ${a.timing}`;
      const day0 = a.state === "measured" ? a.day0 : b?.state === "measured" ? b.day0 : null;
      const open = (a.day0 === day0 && a.day0 === r.latest && r.sessionOpen) || (b?.day0 === day0 && b?.day0 === also.latest && also.sessionOpen);
      const to = day0 === null ? "" : ` → day 0 ${day0}${open ? " (session still open)" : ""}`;
      const other = b === undefined ? `${also.symbol} unmeasured (${cut(String(also.words), CLIP.words)})` : side(also.symbol, b, day0);
      return `${head}${to}: ${side(r.symbol, a, day0)} | ${other}`;
    };
    const anchors = q === null ? [] : q.anchors.map((a, i) => (q.also === undefined
      ? anchorLine(q.symbol, a, q, against, { clipped, short })
      : pair(q, q.also, a, q.also.anchors[i])));
    /** @param {string} name @param {EventSummary} s */
    const groupLine = (name, s) => (s.dependent ? `${name}  ${s.n}  one deal has several rows: no median` : groupRow(name, s));
    const groups = [
      ...view.groups.named.map((g) => groupLine(cut(g.name, CLIP.group), g.summary)), groupLine("all", view.groups.all),
    ];
    /** @param {EventCase} k */
    const row = (k) => {
      if (k.gone === true) return `  ${cut(k.label, CLIP.gone)}: gone`;
      const label = Array.from(k.label).slice(0, LABEL_MAX).join("");
      const stage = k.stage === undefined ? "" : ` ${k.stage}`;
      if (k.state !== "measured" || k.measure === null) return `  ${k.symbol} ${k.date}${stage} ${label}: unmeasured`;
      const figs = figures(k.measure, against);
      // the extras the event digest's case line writes after its figures, written once there
      const extras = caseLine(k, "", against, notes).slice(`: ${k.symbol} ${k.day0} ${label} ${figs}`.length);
      return `  ${k.symbol} ${k.day0}${stage} ${label}: ${figs}${extras}`;
    };
    const shown = list.slice(0, kept);
    /** @type {string[]} */
    const lines = deals.length === 0 ? [] : ["deals, in the view's order:"];
    /** @type {string[]} */
    const flagged = [];
    deals.forEach((d, j) => {
      const all = list.filter((r) => r.deal === j).length;
      const mine = shown.filter((r) => r.deal === j).map((r) => row(r.k));
      flagged.push(...mine);
      const number = bare
        ? `${d.n} ${cut(d.name, CLIP.deal)}`
        : `${d.n} ${cut(d.name, CLIP.deal)} (${COVERED[d.coverage]})${mine.length < all ? ` · ${rows(all)} in the view` : ""}`;
      lines.push(number, ...mine);
    });
    if (loose > 0) {
      const mine = shown.filter((r) => r.deal === -1).map((r) => caseLine(r.k, cut(r.k.group, CLIP.group), against, notes));
      flagged.push(...mine);
      lines.push(`cases without a deal${mine.length < loose ? ` · ${rows(loose)} in the view` : ""}:`, ...mine);
    }
    const reasonLines = reasons.map((r) => `unmeasured, ${r.reason}: ${counted ? rows(r.entries.length) : r.entries.join(", ")}`);
    const goneLine = gone.length === 0 ? [] : [`gone, never measured: ${counted
      ? rows(gone.length)
      : gone.map((k) => cut(k.label, CLIP.gone)).join(", ")}`];
    const bench = c.benchmark;
    const benchShort = bench.symbol !== null && bench.words === null && bench.short && bench.source !== null
      ? [`${bench.symbol}'s bars start ${bench.firstBar} (${cut(bench.source, CLIP.words)}): events before it have nothing to compare with`]
      : [];
    const explained = flagged.some((l) => / · (quiet|elsewhere)( · |$)/.test(l));
    return [
      first, cut(view.title, CLIP.title), measurementLine(view, clipped), ...anchors, ...benchShort, columns, ...groups, ...lines,
      ...reasonLines, ...goneLine, ...(explained ? [FLAGS] : []), ...(p.base === "price" ? [PRICE_SENTENCE] : []),
      deals.length > 0 ? DEAL_SENTENCES : EVENT_SENTENCES,
    ].join("\n");
  };
  let text = compose();
  const over = () => Buffer.byteLength(text) > DIGEST_DEALS_MAX;
  if (over()) { notes = false; text = compose(); }
  while (over() && kept > 0) { kept--; text = compose(); }
  if (over()) { short = true; text = compose(); }
  if (over()) { clipped = true; text = compose(); }
  if (over()) { counted = true; text = compose(); }
  if (over()) { bare = true; text = compose(); }
  // the rows that left come back from the first deal on while they fit
  while (!over() && kept < list.length) {
    const before = text;
    kept++;
    text = compose();
    if (over()) { kept--; text = before; break; }
  }
  if (over()) throw refuse.dealsDigestOverBound();
  return text;
}

/**
 * The digest of a stored event view: the deals digest for a view of the deals kind, the event digest otherwise.
 * @param {EventsView & { id: string }} view
 * @returns {string}
 */
export function viewDigest(view) {
  return isDealsKind(view) ? dealsDigest(view) : eventsDigest(view);
}
