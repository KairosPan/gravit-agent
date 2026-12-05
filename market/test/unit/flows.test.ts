import { describe, expect, it } from "vitest";
import { isRefusal, type Refusal } from "../../src/core/errors.ts";
import {
  FLOW_CURRENCY, FLOW_METHOD, FLOW_REGIONS, FLOW_SOURCE, FLOW_UNITS, FLOW_WINDOWS, flowAsk, sortRows,
  type FlowAsk, type FlowRow,
} from "../../src/live/flows.ts";

const answered = <T,>(v: T | Refusal): T => { if (isRefusal(v)) throw new Error(`refused: ${v.message}`); return v; };
const refused = (v: unknown): Refusal => { if (!isRefusal(v)) throw new Error("answered"); return v; };

describe("the flows tables", () => {
  it("are the six regions' units, the default first", () => {
    expect(FLOW_REGIONS).toEqual(["us", "cn", "hk", "tw", "kr", "crypto"]);
    expect(FLOW_UNITS).toEqual({ us: ["sector"], cn: ["sector", "stock"], hk: ["stock", "market"], tw: ["sector", "stock"], kr: ["market"], crypto: ["chain"] });
  });
  it("carry each table's windows, and a window for every unit a region has and for no other", () => {
    expect(FLOW_WINDOWS).toEqual({
      "us/sector": ["1d", "5d", "20d"], "cn/sector": ["1d", "5d", "10d"], "cn/stock": ["1d", "5d", "10d"],
      "hk/stock": ["1d"], "hk/market": ["1d"], "tw/sector": ["1d"], "tw/stock": ["1d"], "kr/market": ["1d"], "crypto/chain": ["1d", "7d", "30d"],
    });
    const tables = FLOW_REGIONS.flatMap((r) => FLOW_UNITS[r].map((u) => `${r}/${u}`));
    expect(Object.keys(FLOW_WINDOWS).sort()).toEqual([...tables].sort());
  });
  it("say each region's currency", () => {
    expect(FLOW_CURRENCY).toEqual({ us: "USD", cn: "CNY", hk: "HKD", tw: "TWD", kr: "KRW", crypto: "USD" });
  });
  it("word each measure in the market's own sentence and name its source", () => {
    expect(FLOW_METHOD).toEqual({
      estimate: "Main net inflow: Eastmoney's estimate from order sizes (large and extra-large orders, buys less sells). An estimate, not money counted in or out; other vendors' figures differ.",
      creations: "Creations less redemptions: the change in the fund's shares outstanding times its NAV, from the issuer's daily file, a day behind.",
      institutions: "Net buying by the three institutional groups (foreign investors, investment trusts, dealers): TWSE's daily table of shares for each stock, valued at its close and summed by TWSE's industry code. The sum is this market's own.",
      investors: "Net buying by investor type for the whole KOSPI, as Naver gives it from the exchange. The three do not sum to zero: other entities are not in Naver's answer.",
      southbound: "Net buying of Hong Kong shares from the mainland through Stock Connect, by leg, as Eastmoney's data centre gives it from the exchanges.",
      supply: "Dollar stablecoins in circulation on the chain and their change, each token counted at one dollar: money parked on a chain, not buying of any coin.",
    });
    expect(FLOW_SOURCE).toEqual({
      estimate: "Eastmoney · delayed", creations: "State Street", institutions: "TWSE", investors: "Naver", southbound: "Eastmoney", supply: "DefiLlama",
    });
  });
});

describe("flowAsk", () => {
  it("fills a region's first unit, sort in and 30 rows, and leaves the window to the table", () => {
    const ask = answered(flowAsk({ region: "cn" }));
    expect(ask).toEqual({ region: "cn", unit: "sector", sort: "in", limit: 30 });
    expect("window" in ask).toBe(false);
    for (const r of FLOW_REGIONS) expect(answered(flowAsk({ region: r })).unit).toBe(FLOW_UNITS[r][0]);
  });
  it("takes what the ask names", () => {
    expect(flowAsk({ region: "cn", unit: "stock", window: "5d", sort: "out", limit: "10" }))
      .toEqual({ region: "cn", unit: "stock", window: "5d", sort: "out", limit: 10 } satisfies FlowAsk);
    expect(answered(flowAsk({ region: "hk", unit: "market", window: "1d" }))).toMatchObject({ unit: "market", window: "1d" });
    expect(answered(flowAsk({ region: "tw", unit: "stock", limit: 12 })).limit).toBe(12);
  });
  it("counts a limit for a stock table alone: any other table answers the default whatever was asked, a malformed limit never refused", () => {
    for (const limit of [12, "12", "x", "0", -5, 2.5, Number.NaN]) {
      expect(answered(flowAsk({ region: "crypto", window: "30d", limit })).limit, String(limit)).toBe(30);
      expect(answered(flowAsk({ region: "cn", unit: "sector", limit })).limit, String(limit)).toBe(30);
      expect(answered(flowAsk({ region: "hk", unit: "market", limit })).limit, String(limit)).toBe(30);
    }
  });
  it("coerces what it is handed to text before it reads it, as historyAsk does", () => {
    const loose = { region: [" cn "] as unknown as string, unit: 7 as unknown as string, sort: null as unknown as string };
    expect(refused(flowAsk(loose)).message).toBe("flows in cn are by sector or stock");
    expect(answered(flowAsk({ ...loose, unit: undefined }))).toEqual({ region: "cn", unit: "sector", sort: "in", limit: 30 });
  });
  it("takes an empty query value as not named", () => {
    expect(flowAsk({ region: "us", unit: "", window: "", sort: "", limit: "" })).toEqual({ region: "us", unit: "sector", sort: "in", limit: 30 });
  });
  it("refuses a region it does not have, or none, naming the six", () => {
    for (const q of [{ region: "eu" }, {}, { region: "" }, { region: "CN" }]) {
      const r = refused(flowAsk(q));
      expect(r.code).toBe("E_MARKET_BAD_REQUEST");
      expect(r.message).toContain("us, cn, hk, tw, kr, crypto");
    }
  });
  it("refuses a unit the region does not have, naming the ones it has", () => {
    const kr = refused(flowAsk({ region: "kr", unit: "sector" }));
    expect(kr.code).toBe("E_MARKET_BAD_REQUEST");
    expect(kr.message).toContain("market");
    const cn = refused(flowAsk({ region: "cn", unit: "chain" }));
    expect(cn.message).toContain("sector");
    expect(cn.message).toContain("stock");
  });
  it("refuses a window the table does not carry, naming the ones it does", () => {
    const us = refused(flowAsk({ region: "us", window: "10d" }));
    expect(us.code).toBe("E_MARKET_BAD_REQUEST");
    expect(us.message).toContain("1d, 5d, 20d");
    const hk = refused(flowAsk({ region: "hk", unit: "stock", window: "5d" }));
    expect(hk.message).toContain("1d");
    expect(refused(flowAsk({ region: "cn", window: "1w" })).message).toContain("1d, 5d, 10d");
  });
  it("refuses a sort that is not in or out", () => {
    const r = refused(flowAsk({ region: "us", sort: "up" }));
    expect(r.code).toBe("E_MARKET_BAD_REQUEST");
    expect(r.message).toMatch(/\bin\b.*\bout\b/);
  });
  it("reads at most 100 rows and refuses a limit that is not a whole number of rows", () => {
    expect(answered(flowAsk({ region: "cn", unit: "stock", limit: "500" })).limit).toBe(100);
    expect(answered(flowAsk({ region: "cn", unit: "stock", limit: 1000 })).limit).toBe(100);
    expect(answered(flowAsk({ region: "cn", unit: "stock", limit: " 100 " })).limit).toBe(100);
    for (const limit of ["x", "0", "-5", "2.5", "1e3", 0, 2.5, Number.NaN]) {
      expect(refused(flowAsk({ region: "cn", unit: "stock", limit })).code, String(limit)).toBe("E_MARKET_BAD_REQUEST");
    }
  });
});

describe("sortRows", () => {
  const row = (id: string, flows: FlowRow["flows"]): FlowRow => ({ id, name: id, flows });
  const rows: FlowRow[] = [
    row("a", { creations: { "1d": 5, "5d": -1 } }),
    row("b", { creations: { "1d": -3 } }),
    row("c", { creations: { "1d": null } }),
    row("d", { creations: { "1d": 10 }, estimate: { "1d": -100 } }),
    row("e", { creations: { "1d": 5 } }),
    row("f", {}),
    row("g", { creations: { "1d": -8 } }),
  ];
  const ids = (rs: FlowRow[]) => rs.map((r) => r.id).join("");

  it("puts the largest inflow first for in, a missing figure last, ties in their order", () => {
    expect(ids(sortRows(rows, "creations", "1d", "in"))).toBe("daebgcf");
  });
  it("puts the largest outflow first for out, a missing figure still last", () => {
    expect(ids(sortRows(rows, "creations", "1d", "out"))).toBe("gbaedcf");
  });
  it("sorts by the asked measure at the asked window", () => {
    expect(ids(sortRows(rows, "creations", "5d", "in"))).toBe("abcdefg");
    expect(ids(sortRows(rows, "estimate", "1d", "out"))).toBe("dabcefg");
  });
  it("leaves the rows it was given as they were", () => {
    const before = ids(rows);
    sortRows(rows, "creations", "1d", "in");
    expect(ids(rows)).toBe(before);
  });
});
