/** DEFILLAMA: dollar stablecoins by chain for the flows read (flows.ts), from DefiLlama's one stablecoins answer: for each asset pegged to the
 * dollar (`pegType` "peggedUSD"), what is in circulation on each chain now and a day, a week and a month before. A chain's `amount` is the
 * sum of its dollar assets now; a window's change is, summed over those assets, current less that window's previous figure. An asset without
 * that figure on the chain is not in the window's sum, and a chain where none has it is null there, never its whole current counted as
 * moved. Money parked on a chain, not buying of any coin. The rows are the twelve chains with the most, largest first (the flows source sorts
 * them by the window); `total` sums every chain, not only the twelve. DefiLlama stamps no date: `asOf` is the read's own date in UTC. One ask,
 * bounded at 8 s and 2 MB and asked once more after a timeout; dollars to the cent. A refusal is in the market's words, never a source's
 * text, a URL or a thrown message. */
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
const TOTAL_NAME = "All dollar stablecoins";
type Window = "1d" | "7d" | "30d";
/** each window and the previous figure it is measured from */
const BEFORE: readonly (readonly [Window, string])[] = [["1d", "circulatingPrevDay"], ["7d", "circulatingPrevWeek"], ["30d", "circulatingPrevMonth"]];

const unavailable = (): Refusal =>
  no("E_VENUE_UNREACHABLE", { venue: FLOW_SOURCE.supply, message: "DefiLlama is not answering: stablecoin supply cannot be read now" });
const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
/** dollars to the cent (never -0) */
const cents = (x: number): number => Math.round(x * 100) / 100 + 0;
/** a figure's dollars (`{ peggedUSD: n }`); null when it has none */
const usd = (v: unknown): number | null => (isRecord(v) && typeof v.peggedUSD === "number" && Number.isFinite(v.peggedUSD) ? v.peggedUSD : null);

/** a chain's dollar stablecoins now and each window's change (null while no asset on it has that window's figure), unrounded */
interface Chain { name: string; amount: number; change: Record<Window, number | null> }

/** every chain of the answer's dollar-pegged assets; null for an answer without a list of assets or without one dollar asset on a chain */
function chainsOf(value: unknown): Chain[] | null {
  if (!isRecord(value) || !Array.isArray(value.peggedAssets)) return null;
  const chains = new Map<string, Chain>();
  for (const asset of value.peggedAssets) {
    if (!isRecord(asset) || asset.pegType !== "peggedUSD" || !isRecord(asset.chainCirculating)) continue;
    for (const [name, on] of Object.entries(asset.chainCirculating)) {
      if (!isRecord(on) || !name.trim()) continue;
      const current = usd(on.current);
      if (current === null) continue;
      let chain = chains.get(name);
      if (!chain) { chain = { name, amount: 0, change: { "1d": null, "7d": null, "30d": null } }; chains.set(name, chain); }
      chain.amount += current;
      for (const [w, key] of BEFORE) {
        const before = usd(on[key]);
        if (before !== null) chain.change[w] = (chain.change[w] ?? 0) + current - before;
      }
    }
  }
  return chains.size ? [...chains.values()] : null;
}

/** a change's figures by window, to the cent */
function supplyOf(change: Record<Window, number | null>): FlowFigures {
  const figures: FlowFigures = {};
  for (const [w] of BEFORE) figures[w] = change[w] === null ? null : cents(change[w]);
  return figures;
}

export function cryptoFlows(deps: { http: CnHttp; clock?: () => number }): { chains(): Promise<FlowPart | Refusal> } {
  const now = deps.clock ?? Date.now;
  const http = politeHosts(deps.http, [LLAMA_HOST], deps.clock ? { clock: deps.clock } : {});
  return {
    /** the twelve chains with the most dollar stablecoins, largest first, and every chain's total */
    async chains() {
      let value: unknown;
      try {
        const reply = await retryOnce(() => http(LLAMA_URL, { timeoutMs: CRYPTO_FLOWS_TIMEOUT_MS, maxBytes: BODY_LIMIT }));
        if (reply.status !== 200) return unavailable();
        value = JSON.parse(new TextDecoder("utf-8").decode(reply.bytes));
      } catch { return unavailable(); }
      const chains = chainsOf(value);
      if (!chains) return unavailable();
      const rows = [...chains].sort((a, b) => b.amount - a.amount).slice(0, STABLECOIN_CHAINS).map((c): FlowRow => ({
        id: c.name.toLowerCase().replace(/\s+/g, "-"), name: c.name, amount: cents(c.amount), flows: { supply: supplyOf(c.change) },
      }));
      const all: Record<Window, number | null> = { "1d": null, "7d": null, "30d": null };
      for (const c of chains) for (const [w] of BEFORE) if (c.change[w] !== null) all[w] = (all[w] ?? 0) + c.change[w];
      const total = { name: TOTAL_NAME, amount: cents(chains.reduce((t, c) => t + c.amount, 0)), flows: { supply: supplyOf(all) } };
      // the table is the twelve largest, every one of them read (all the chains there are, when there are fewer)
      return { rows, asOf: new Date(now()).toISOString().slice(0, 10), of: rows.length, missing: [], total };
    },
  };
}
