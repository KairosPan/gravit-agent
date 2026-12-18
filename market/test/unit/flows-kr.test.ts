import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isRefusal, type Refusal } from "../../src/core/errors.ts";
import type { CnHttp, CnReply } from "../../src/live/cn-http.ts";
import { KR_TREND_URL, krFlows } from "../../src/live/flows-kr.ts";
import type { FlowPart } from "../../src/live/flows.ts";

const TREND = readFileSync(new URL("../fixtures/flows/kr-kospi-trend.json", import.meta.url), "utf8");
const text = (s: string, status = 200): CnReply => ({ status, bytes: new TextEncoder().encode(s) });
const part = (v: FlowPart | Refusal): FlowPart => { if (isRefusal(v)) throw new Error(`refused: ${v.message}`); return v; };
const refused = (v: FlowPart | Refusal): Refusal => { if (!isRefusal(v)) throw new Error("answered"); return v; };

/** a fake Naver: what the trend ask answers (the fixture unless said), the URLs asked and each ask's bounds */
function net(answer: (n: number) => CnReply = () => text(TREND)) {
  const sent: string[] = [];
  const inits: Array<Parameters<CnHttp>[1]> = [];
  const http: CnHttp = async (url, init) => { sent.push(url); inits.push(init); return answer(sent.length); };
  return { http, sent, inits };
}
const UNAVAILABLE = { code: "E_VENUE_UNREACHABLE", message: "Naver is not answering: Korea's flows cannot be read now" };

describe("krFlows().market()", () => {
  it("asks Naver's KOSPI trend once, bounded at 8 s and 64 KB", async () => {
    const n = net();
    part(await krFlows({ http: n.http }).market());
    expect(n.sent).toEqual(["https://m.stock.naver.com/api/index/KOSPI/trend"]);
    expect(KR_TREND_URL).toBe(n.sent[0]);
    expect(n.inits).toEqual([expect.objectContaining({ timeoutMs: 8_000, maxBytes: 64 * 1024 })]);
  });

  it("the fixture: individuals, foreigners, institutions in KRW (억원 × 100,000,000), as of the answer's business date", async () => {
    const p = part(await krFlows({ http: net().http }).market());
    expect(p).toEqual({
      rows: [
        { id: "individuals", name: "Individuals", flows: { investors: { "1d": -414200000000 } } },
        { id: "foreigners", name: "Foreigners", flows: { investors: { "1d": -1007900000000 } } },
        { id: "institutions", name: "Institutions", flows: { investors: { "1d": 470600000000 } } },
      ],
      asOf: "2026-12-04", of: 3, missing: [],
    });
  });

  it("a figure without commas, with a plus sign or zero parses", async () => {
    const body = JSON.stringify({ bizdate: "20261203", personalValue: "0", foreignValue: "+12", institutionalValue: "-1,234,567" });
    const p = part(await krFlows({ http: net(() => text(body)).http }).market());
    expect(p.rows.map((r) => r.flows.investors!["1d"])).toEqual([0, 1_200_000_000, -123_456_700_000_000]);
    expect(p.asOf).toBe("2026-12-03");
  });

  it("a value that is not a signed number with commas is refused, never read as 0", async () => {
    const bad: unknown[] = ["-", "", "4,14,2", "1.2.3", "-4,142억", 4142, null];
    for (const v of bad) {
      const body = JSON.stringify({ ...JSON.parse(TREND), foreignValue: v });
      expect(refused(await krFlows({ http: net(() => text(body)).http }).market()), String(v)).toMatchObject(UNAVAILABLE);
    }
    const { institutionalValue: _, ...short } = JSON.parse(TREND) as Record<string, string>;
    expect(refused(await krFlows({ http: net(() => text(JSON.stringify(short))).http }).market())).toMatchObject(UNAVAILABLE);
  });

  it("an answer without a business date is refused: no date is made up", async () => {
    for (const bizdate of [undefined, "", "2026-12-04", "202612"]) {
      const body = JSON.stringify({ ...JSON.parse(TREND), bizdate });
      expect(refused(await krFlows({ http: net(() => text(body)).http }).market())).toMatchObject(UNAVAILABLE);
    }
  });

  it("a status other than 200, a body that does not parse, a thrown ask: refused in the market's words", async () => {
    const answers: Array<() => CnReply> = [() => text("", 500), () => text("<html>"), () => text("[]"), () => { throw new Error("paused"); }];
    for (const a of answers) expect(refused(await krFlows({ http: net(a).http }).market())).toMatchObject(UNAVAILABLE);
  });

  it("a timeout is asked once more, and the second answer is read", async () => {
    const n = net((k) => { if (k === 1) throw new Error("timeout"); return text(TREND); });
    expect(part(await krFlows({ http: n.http }).market()).rows).toHaveLength(3);
    expect(n.sent).toHaveLength(2);
  });
});
