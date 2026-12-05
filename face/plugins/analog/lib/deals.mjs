// face/plugins/analog/lib/deals.mjs
/**
 * The deals among a view's cases. A deal is the rows whose `deal` texts are equal; the program compares those texts
 * and prints them with each row's side and stage, and never reads what they say. A row without a `deal` belongs to no
 * deal. Pure functions: no clock, no I/O, no imports.
 *
 * A deal's sides are its distinct stocks: a distinct `symbol` among its rows not marked `gone`, a distinct `label`
 * among its `gone` rows. A side is measured when any of its rows is; a deal's coverage is `all` when every side is,
 * `none` when none is, `some` otherwise. Rows of one deal are dependent when two or more of them are measured.
 */

/** The words a `gone` row carries in place of a measure. */
export const GONE_WORDS = "no longer trades: there are no bars to measure";

/**
 * @typedef {{ deal?: unknown, symbol?: unknown, label?: unknown, gone?: unknown, state?: unknown }} DealRow
 * @typedef {{ name: string, symbol: string | null, gone: boolean, measured: boolean }} Side
 * @typedef {"all" | "some" | "none"} Coverage
 * @typedef {{ n: number, name: string, sides: Side[], coverage: Coverage }} Deal
 * @typedef {{ asked: number, all: number, some: number, none: number }} DealCounts
 */

/** @param {DealRow} c @returns {string | undefined} the row's deal text; undefined when it names none */
const dealOf = (c) => (typeof c.deal === "string" ? c.deal : undefined);

/**
 * The deals among `cases`, in the order their text first appears, numbered from 1.
 * @param {DealRow[]} cases
 * @returns {Deal[]}
 */
export function dealsOf(cases) {
  /** @type {Map<string, Map<string, Side>>} deal text to its sides, keyed by kind and name */
  const deals = new Map();
  for (const c of cases) {
    const deal = dealOf(c);
    if (deal === undefined) continue;
    let sides = deals.get(deal);
    if (!sides) deals.set(deal, (sides = new Map()));
    const gone = c.gone === true;
    const symbol = typeof c.symbol === "string" ? c.symbol : null;
    const name = gone ? String(c.label ?? "") : String(symbol ?? "");
    const key = JSON.stringify([gone, name]);
    const side = sides.get(key) ?? { name, symbol, gone, measured: false };
    if (c.state === "measured") side.measured = true;
    sides.set(key, side);
  }
  return [...deals].map(([name, sides], i) => {
    const all = [...sides.values()];
    const measured = all.filter((s) => s.measured).length;
    /** @type {Coverage} */
    const coverage = measured === all.length ? "all" : measured === 0 ? "none" : "some";
    return { n: i + 1, name, sides: all, coverage };
  });
}

/**
 * How many deals were asked about, and how many of them are covered on every side, on some, on none.
 * @param {Deal[]} deals
 * @returns {DealCounts}
 */
export function dealCounts(deals) {
  const counts = { asked: deals.length, all: 0, some: 0, none: 0 };
  for (const d of deals) counts[d.coverage] += 1;
  return counts;
}

/**
 * Whether two or more measured cases share a deal.
 * @param {DealRow[]} cases
 * @returns {boolean}
 */
export function dependentIn(cases) {
  /** @type {Set<string>} */
  const seen = new Set();
  for (const c of cases) {
    const deal = dealOf(c);
    if (deal === undefined || c.state !== "measured") continue;
    if (seen.has(deal)) return true;
    seen.add(deal);
  }
  return false;
}

/**
 * Whether a view is of the deals kind: it holds deals, or its query names the other side (`also`), or a case is `gone`.
 * @param {{ cases: DealRow[], query?: { also?: unknown, [key: string]: unknown } | null, deals?: unknown }} view
 * @returns {boolean}
 */
export function isDealsKind(view) {
  return Array.isArray(view.deals) || Boolean(view.query?.also) || view.cases.some((c) => c.gone === true);
}
