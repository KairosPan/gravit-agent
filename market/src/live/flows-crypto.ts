/** DEFILLAMA: dollar stablecoins by chain for the flows read (flows.ts), from DefiLlama's one stablecoins answer: for each asset pegged to the
 * dollar (`pegType` "peggedUSD"), what is in circulation on each chain now and a day, a week and a month before, in tokens, each counted at
 * one dollar. A chain's `amount` is the sum of its dollar assets now. A window's change is, over those assets, current less that window's
 * previous figure, summed over the assets that have it; what the others hold now is the window's left-out supply, which the change cannot
 * speak for. So a window is given only when at least one asset has its figure and the left-out supply is at most SUPPLY_LEFT_OUT_MAX of the
 * chain's amount; past that it is null and a note says why, and one note names the chains (and the total) with a window given while some
 * of their supply was left out. A figure DefiLlama did not give is never counted as no change. Money parked on a chain, not buying of any
 * coin. The rows are the
 * twelve chains with the most, largest first (the flows source sorts them by the window); `total` is every chain's assets together, under the
 * same rules. Notes speak of the twelve and the total alone. DefiLlama stamps no date: `asOf` is the read's own date in UTC. One ask, bounded
 * at 8 s and 2 MB and asked once more after a timeout; dollars to the cent. A refusal is in the market's words, never a source's text, a URL
 * or a thrown message. */
import type { Refusal } from "../core/errors.ts";
import { no } from "../refuse.ts";
import type { CnHttp } from "./cn-http.ts";
import { FLOW_SOURCE, type FlowFigures, type FlowPart, type FlowRow } from "./flows.ts";
import { LLAMA_HOST, politeHosts, retryOnce } from "./local-http.ts";

export const LLAMA_URL = `https://${LLAMA_HOST}/stablecoins?includePrices=false`;
export const CRYPTO_FLOWS_TIMEOUT_MS = 8_000;
const BODY_LIMIT = 2 * 1024 * 1024;
/** the chains drawn: the twelve with the most dollar stablecoins */
export const STABLECOIN_CHAINS = 12;
/** the most of a chain's supply (or of all of it, for the total) that may have no figure at a window's start for the window's change to be given */
export const SUPPLY_LEFT_OUT_MAX = 0.05;
const TOTAL_NAME = "All dollar stablecoins";
/** the note on the chains (and the total), in the table's order, with a window given while some of their supply had no figure at its start */
const partialNote = (names: readonly string[]): string =>
  `A window's change counts only the stablecoins that have a figure at its start, for ${names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`}`;
type Window = "1d" | "7d" | "30d";
/** each window, the previous figure it is measured from, and how far back that is in words */
const BEFORE: readonly (readonly [Window, string, string])[] = [
  ["1d", "circulatingPrevDay", "a day"], ["7d", "circulatingPrevWeek", "a week"], ["30d", "circulatingPrevMonth", "a month"],
];

const unavailable = (): Refusal =>
  no("E_VENUE_UNREACHABLE", { venue: FLOW_SOURCE.supply, message: "DefiLlama is not answering: stablecoin supply cannot be read now" });
const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
/** dollars to the cent (never -0) */
const cents = (x: number): number => Math.round(x * 100) / 100 + 0;
/** a figure's dollars (`{ peggedUSD: n }`); null when it has none */
const usd = (v: unknown): number | null => (isRecord(v) && typeof v.peggedUSD === "number" && Number.isFinite(v.peggedUSD) ? v.peggedUSD : null);

/** dollar stablecoins somewhere (a chain, or every chain together), unrounded: what is there now and, by window, the change of the assets
 * that have the window's previous figure (null while none has) and what the assets without it hold now */
interface Tally { amount: number; windows: Record<Window, { change: number | null; leftOut: number }> }
const tally = (): Tally => ({ amount: 0, windows: { "1d": { change: null, leftOut: 0 }, "7d": { change: null, leftOut: 0 }, "30d": { change: null, leftOut: 0 } } });

/** one dollar asset on one chain: its current figure, and each window's change or left-out supply */
function add(t: Tally, current: number, on: Record<string, unknown>): void {
  t.amount += current;
  for (const [w, key] of BEFORE) {
    const before = usd(on[key]);
    const at = t.windows[w];
    if (before === null) at.leftOut += current;
    else at.change = (at.change ?? 0) + current - before;
  }
}

/** every chain of the answer's dollar-pegged assets, and all of them together; null for an answer without a list of assets or without one
 * dollar asset on a chain */
function chainsOf(value: unknown): { chains: Array<{ name: string } & Tally>; all: Tally } | null {
  if (!isRecord(value) || !Array.isArray(value.peggedAssets)) return null;
  const chains = new Map<string, { name: string } & Tally>();
  const all = tally();
  for (const asset of value.peggedAssets) {
    if (!isRecord(asset) || asset.pegType !== "peggedUSD" || !isRecord(asset.chainCirculating)) continue;
    for (const [name, on] of Object.entries(asset.chainCirculating)) {
      if (!isRecord(on) || !name.trim()) continue;
      const current = usd(on.current);
      if (current === null) continue;
      let chain = chains.get(name);
      if (!chain) { chain = { name, ...tally() }; chains.set(name, chain); }
      add(chain, current, on);
      add(all, current, on);
    }
  }
  return chains.size ? { chains: [...chains.values()], all } : null;
}

/** a tally's figures by window, to the cent: null where no asset has the window's figure, or where more than SUPPLY_LEFT_OUT_MAX of the
 * amount has none (then a note, `whose` the possessive it opens with); `partial` when a given window still left something out */
function figuresOf(t: Tally, whose: string): { supply: FlowFigures; notes: string[]; partial: boolean } {
  const supply: FlowFigures = {};
  const notes: string[] = [];
  let partial = false;
  for (const [w, , back] of BEFORE) {
    const { change, leftOut } = t.windows[w];
    supply[w] = null;
    if (change === null) continue;
    const share = t.amount > 0 ? leftOut / t.amount : 0;
    if (share > SUPPLY_LEFT_OUT_MAX) {
      notes.push(`${whose} ${w} change is not given: ${Math.round(share * 100)}% of its supply has no figure ${back} before`);
      continue;
    }
    supply[w] = cents(change);
    if (leftOut !== 0) partial = true;
  }
  return { supply, notes, partial };
}

export function cryptoFlows(deps: { http: CnHttp; clock?: () => number }): { chains(): Promise<FlowPart | Refusal> } {
  const now = deps.clock ?? Date.now;
  const http = politeHosts(deps.http, [LLAMA_HOST], deps.clock ? { clock: deps.clock } : {});
  return {
    /** the twelve chains with the most dollar stablecoins, largest first, and all of them together; notes on the windows not given */
    async chains() {
      let value: unknown;
      try {
        const reply = await retryOnce(() => http(LLAMA_URL, { timeoutMs: CRYPTO_FLOWS_TIMEOUT_MS, maxBytes: BODY_LIMIT }));
        if (reply.status !== 200) return unavailable();
        value = JSON.parse(new TextDecoder("utf-8").decode(reply.bytes));
      } catch { return unavailable(); }
      const read = chainsOf(value);
      if (!read) return unavailable();
      const notes: string[] = [];
      /** the chains, then the total, with a window given while some of their supply was left out */
      const partial: string[] = [];
      const rows = [...read.chains].sort((a, b) => b.amount - a.amount).slice(0, STABLECOIN_CHAINS).map((c): FlowRow => {
        const f = figuresOf(c, `${c.name}'s`);
        notes.push(...f.notes);
        if (f.partial) partial.push(c.name);
        return { id: c.name.toLowerCase().replace(/\s+/g, "-"), name: c.name, amount: cents(c.amount), flows: { supply: f.supply } };
      });
      const all = figuresOf(read.all, `${TOTAL_NAME}'`);
      notes.push(...all.notes);
      if (all.partial) partial.push(TOTAL_NAME);
      if (partial.length) notes.push(partialNote(partial));
      const total = { name: TOTAL_NAME, amount: cents(read.all.amount), flows: { supply: all.supply } };
      // the table is the twelve largest, every one of them read (all the chains there are, when there are fewer)
      return { rows, asOf: new Date(now()).toISOString().slice(0, 10), of: rows.length, missing: [], total, notes };
    },
  };
}
