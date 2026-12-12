/** NAVER: Korea's net buying by investor type for the flows read (flows.ts): the whole KOSPI's day as Naver's trend answer gives it from the
 * exchange, individuals, foreigners and institutions, each in 억원 (a hundred million won) written with a sign and commas ("-4,142",
 * "+4,706"), here in KRW; `asOf` is the answer's business date. Other entities are not in the answer, so the three do not sum to zero. One
 * ask, bounded at 8 s and 64 KB and asked once more after a timeout. An answer that lacks a figure or its date, or writes one otherwise, is
 * refused whole, never read as 0. A refusal is in the market's words, never a source's text, a URL or a thrown message. */
import type { Refusal } from "../core/errors.ts";
import { no } from "../refuse.ts";
import type { CnHttp } from "./cn-http.ts";
import { FLOW_SOURCE, type FlowPart, type FlowRow } from "./flows.ts";
import { NAVER_HOSTS, politeHosts, retryOnce } from "./local-http.ts";

export const KR_TREND_URL = "https://m.stock.naver.com/api/index/KOSPI/trend";
export const KR_FLOWS_TIMEOUT_MS = 8_000;
const BODY_LIMIT = 64 * 1024;
/** 억, a hundred million: the unit of Naver's figures */
const EOK = 100_000_000;
/** the answer's three figures, in the table's order */
const INVESTORS: readonly { key: string; id: string; name: string }[] = [
  { key: "personalValue", id: "individuals", name: "Individuals" },
  { key: "foreignValue", id: "foreigners", name: "Foreigners" },
  { key: "institutionalValue", id: "institutions", name: "Institutions" },
];

const unavailable = (): Refusal =>
  no("E_VENUE_UNREACHABLE", { venue: FLOW_SOURCE.investors, message: "Naver is not answering: Korea's flows cannot be read now" });
const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

/** a figure as Naver writes it, in 억원: a sign, then digits grouped by commas ("-10,079", "+4,706", "0"); null for anything else */
function eokOf(v: unknown): number | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  return /^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)$/.test(s) ? Number(s.replaceAll(",", "")) : null;
}

export function krFlows(deps: { http: CnHttp; clock?: () => number }): { market(): Promise<FlowPart | Refusal> } {
  const http = politeHosts(deps.http, NAVER_HOSTS, deps.clock ? { clock: deps.clock } : {});
  return {
    /** the three investor types' net buying of the day, in KRW */
    async market() {
      let value: unknown;
      try {
        const reply = await retryOnce(() => http(KR_TREND_URL, { timeoutMs: KR_FLOWS_TIMEOUT_MS, maxBytes: BODY_LIMIT }));
        if (reply.status !== 200) return unavailable();
        value = JSON.parse(new TextDecoder("utf-8").decode(reply.bytes));
      } catch { return unavailable(); }
      if (!isRecord(value)) return unavailable();
      const d = typeof value.bizdate === "string" ? /^(\d{4})(\d{2})(\d{2})$/.exec(value.bizdate) : null;
      if (!d) return unavailable();
      const rows: FlowRow[] = [];
      for (const i of INVESTORS) {
        const eok = eokOf(value[i.key]);
        if (eok === null) return unavailable();
        rows.push({ id: i.id, name: i.name, flows: { investors: { "1d": eok * EOK + 0 } } });
      }
      return { rows, asOf: `${d[1]}-${d[2]}-${d[3]}`, of: INVESTORS.length, missing: [] };
    },
  };
}
