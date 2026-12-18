import { readFileSync } from "node:fs";
import { crc32, deflateRawSync, inflateRawSync } from "node:zlib";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { XLSX_MAX_CELLS, XLSX_MAX_ENTRY_BYTES, XLSX_MAX_FILE_BYTES, xlsxRows } from "../../src/live/xlsx-rows.ts";

// every inflate the reader does is counted, so a refusal can be shown to come before any inflating
vi.mock("node:zlib", async (importOriginal) => {
  const z = await importOriginal<typeof import("node:zlib")>();
  return { ...z, inflateRawSync: vi.fn(z.inflateRawSync) };
});
const inflated = vi.mocked(inflateRawSync);
beforeEach(() => { inflated.mockClear(); });

const XLC = new Uint8Array(readFileSync(new URL("../fixtures/flows/us-ssga-xlc.xlsx", import.meta.url)));
const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s);
function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/** one entry of a hand-made zip: deflated when `method` is 8 (the default), its bytes as they are otherwise; `flags`, `size` (the stated uncompressed size), `csize` (the stated
 * compressed size) and `at` (the local header's offset) as the central directory states them, when a test needs them to lie */
interface Part { name: string; data: string | Uint8Array; method?: number; flags?: number; size?: number; csize?: number; at?: number }
/** a zip as the format writes it: each entry's local header and data, then the central directory, then its end record */
function zip(parts: Part[], o: { zip64?: boolean } = {}): Uint8Array {
  const out: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const p of parts) {
    const raw = typeof p.data === "string" ? utf8(p.data) : p.data;
    const method = p.method ?? 8;
    const body = method === 8 ? new Uint8Array(deflateRawSync(raw)) : raw;
    const name = utf8(p.name);
    const crc = crc32(raw);
    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, p.flags ?? 0, true); lv.setUint16(8, method, true);
    lv.setUint32(14, crc, true); lv.setUint32(18, body.length, true); lv.setUint32(22, raw.length, true); lv.setUint16(26, name.length, true);
    local.set(name, 30);
    const head = new Uint8Array(46 + name.length);
    const cv = new DataView(head.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, p.flags ?? 0, true);
    cv.setUint16(10, method, true); cv.setUint32(16, crc, true); cv.setUint32(20, p.csize ?? body.length, true);
    cv.setUint32(24, p.size ?? raw.length, true); cv.setUint16(28, name.length, true); cv.setUint32(42, p.at ?? offset, true);
    head.set(name, 46);
    out.push(local, body);
    central.push(head);
    offset += local.length + body.length;
  }
  const size = central.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, o.zip64 ? 0xffff : parts.length, true); ev.setUint16(10, o.zip64 ? 0xffff : parts.length, true);
  ev.setUint32(12, size, true); ev.setUint32(16, o.zip64 ? 0xffffffff : offset, true);
  return concat([...out, ...central, end]);
}
const NS = `xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"`;
const sst = (items: string[]): string => `<?xml version="1.0" encoding="UTF-8"?><sst ${NS} count="${items.length}" uniqueCount="${items.length}">${items.map((x) => `<si>${x}</si>`).join("")}</sst>`;
const sheet = (rows: string): string => `<?xml version="1.0" encoding="UTF-8"?><worksheet ${NS}><dimension ref="A1:D3"/><sheetData>${rows}</sheetData></worksheet>`;
/** a small workbook: two shared strings and a sheet of three rows */
const SMALL_SST = sst(["<t>Fund Name:</t>", "<t>R&amp;D &lt;fund&gt;</t>"]);
const SMALL_SHEET = sheet(
  `<row r="1" spans="1:3"><c r="A1" t="s" s="0"><v>0</v></c><c r="C1" t="inlineStr"><is><t>inline</t></is></c></row>`
  + `<row r="2"><c r="B2" t="n" s="37"><v>6.83011794E8</v></c><c r="D2" t="s"><v>1</v></c></row>`
  + `<row r="4"><c r="A4" s="25"/><c r="B4" s="25"/></row>`,
);
const SMALL_ROWS = [["Fund Name:", "", "inline"], ["", "6.83011794E8", "", "R&D <fund>"], ["", ""]];
const small = (o: { sheet?: Partial<Part>; strings?: Partial<Part> } = {}, z: { zip64?: boolean } = {}): Uint8Array => zip([
  { name: "[Content_Types].xml", data: "<Types/>" },
  { name: "xl/sharedStrings.xml", data: SMALL_SST, ...o.strings },
  { name: "xl/worksheets/sheet1.xml", data: SMALL_SHEET, ...o.sheet },
], z);

describe("xlsxRows on State Street's XLC file", () => {
  const rows = xlsxRows(XLC);

  it("reads the first sheet: the fund's name, its ticker, the header, then the latest day", () => {
    expect(rows).not.toBeNull();
    expect(rows![0]![0]).toBe("Fund Name:");
    expect(rows![0]).toHaveLength(2);
    expect(rows![1]).toEqual(["Ticker Symbol:", "XLC"]);
    expect(rows![2]).toEqual(["Date", "NAV", "Shares Outstanding", "Total Net Assets"]);
    expect(rows![3]).toEqual(["03-Dec-2026", "108.63869", "2.0495E8", "2.226549944575E10"]);
    expect(rows![4]).toEqual(["02-Dec-2026", "110.517744", "2.05E8", "2.265613743945E10"]);
  });
  it("keeps every row of the sheet in order, the footnotes' empty cells as empty strings", () => {
    expect(rows!.length).toBeGreaterThan(2000);
    expect(rows!.at(-1)).toEqual(["", "", "", "", "", "", "", "", ""]);
  });
  it("the same bytes with the last 100 cut off are not such a file", () => {
    expect(xlsxRows(XLC.subarray(0, XLC.length - 100))).toBeNull();
  });
  it("an entry bound below the sheet's stated size refuses the file before inflating anything", () => {
    expect(xlsxRows(XLC, { maxEntryBytes: 400_000 })).toBeNull();
    expect(inflated).not.toHaveBeenCalled();
  });
});

describe("xlsxRows on a hand-made workbook", () => {
  it("shared strings resolved and unescaped, an inline string, a number as its text; a missing cell is an empty string at its column", () => {
    expect(xlsxRows(small())).toEqual(SMALL_ROWS);
    // the two entries read, and nothing else (the counting the refusals below rely on sees the reader's inflates)
    expect(inflated).toHaveBeenCalledTimes(2);
  });
  it("stored entries read as deflated ones do", () => {
    expect(xlsxRows(small({ sheet: { method: 0 }, strings: { method: 0 } }))).toEqual(SMALL_ROWS);
  });
  it("a rich shared string's runs are one text, its phonetic reading left out", () => {
    const rich = sst([`<r><t xml:space="preserve">Important </t></r><r><rPr><b/></rPr><t>Information</t></r><rPh sb="0" eb="1"><t>x</t></rPh>`]);
    const rows = xlsxRows(zip([
      { name: "xl/sharedStrings.xml", data: rich },
      { name: "xl/worksheets/sheet1.xml", data: sheet(`<row r="1"><c r="A1" t="s"><v>0</v></c></row>`) },
    ]));
    expect(rows).toEqual([["Important Information"]]);
  });
  it("a cell without its column is the one after the cell before; an empty row is an empty list", () => {
    const rows = xlsxRows(zip([
      { name: "xl/worksheets/sheet1.xml", data: sheet(`<row r="1"><c r="B1"><v>1</v></c><c><v>2</v></c></row><row r="2"/><row r="3"><c r="AA3"><v>3</v></c></row>`) },
    ]));
    expect(rows).toEqual([["", "1", "2"], [], [...Array<string>(26).fill(""), "3"]]);
  });
  it("a workbook without shared strings reads its inline strings", () => {
    const rows = xlsxRows(zip([
      { name: "xl/worksheets/sheet1.xml", data: sheet(`<row r="1"><c r="A1" t="inlineStr"><is><t>Date</t></is></c></row>`) },
    ]));
    expect(rows).toEqual([["Date"]]);
  });
  it("the first sheet is sheet1, wherever the directory lists it", () => {
    const rows = xlsxRows(zip([
      { name: "xl/worksheets/sheet2.xml", data: sheet(`<row r="1"><c r="A1" t="inlineStr"><is><t>second</t></is></c></row>`) },
      { name: "xl/worksheets/sheet1.xml", data: sheet(`<row r="1"><c r="A1" t="inlineStr"><is><t>first</t></is></c></row>`) },
    ]));
    expect(rows).toEqual([["first"]]);
  });
});

describe("xlsxRows answers null for anything that is not such a file", () => {
  it("no bytes, a page, bytes that are no zip", () => {
    expect(xlsxRows(new Uint8Array())).toBeNull();
    expect(xlsxRows(utf8("<!DOCTYPE html><html><body>Access denied</body></html>"))).toBeNull();
    expect(xlsxRows(new Uint8Array(4096).fill(0x50))).toBeNull();
  });
  it("a zip without a worksheet", () => {
    expect(xlsxRows(zip([{ name: "xl/sharedStrings.xml", data: SMALL_SST }]))).toBeNull();
  });
  it("a file over 2 MB, before inflating anything", () => {
    const pad: Part = { name: "xl/media/pad.bin", data: new Uint8Array(2_100_000), method: 0 };
    const big = zip([{ name: "xl/sharedStrings.xml", data: SMALL_SST }, { name: "xl/worksheets/sheet1.xml", data: SMALL_SHEET }, pad]);
    expect(big.length).toBeGreaterThan(2_000_000);
    expect(xlsxRows(big)).toBeNull();
    expect(inflated).not.toHaveBeenCalled();
    // the same workbook under the bound reads
    expect(xlsxRows(zip([{ name: "xl/sharedStrings.xml", data: SMALL_SST }, { name: "xl/worksheets/sheet1.xml", data: SMALL_SHEET }]))).toEqual(SMALL_ROWS);
  });
  it("an entry whose stated size is over the bound, before inflating anything", () => {
    expect(xlsxRows(small({ sheet: { size: 9_000_000 } }))).toBeNull();
    expect(inflated).not.toHaveBeenCalled();
    expect(xlsxRows(small(), { maxEntryBytes: 100 })).toBeNull();
    expect(inflated).not.toHaveBeenCalled();
  });
  it("an entry that inflates to more than its stated size", () => {
    expect(xlsxRows(small({ sheet: { size: SMALL_SHEET.length - 10 } }))).toBeNull();
  });
  it("an entry that inflates to less than its stated size", () => {
    expect(xlsxRows(small({ sheet: { size: SMALL_SHEET.length + 10 } }))).toBeNull();
  });
  it("a stored entry whose bytes do not match their checksum", () => {
    const bytes = small({ sheet: { method: 0 } });
    const at = Buffer.from(bytes).indexOf("6.83011794E8");
    bytes[at] = "7".charCodeAt(0);
    expect(xlsxRows(bytes)).toBeNull();
  });
  it("a zip64 file", () => {
    expect(xlsxRows(small({}, { zip64: true }))).toBeNull();
  });
  it("an encrypted entry", () => {
    expect(xlsxRows(small({ sheet: { flags: 1 } }))).toBeNull();
  });
  it("an entry whose local header is outside the file, or not a local header", () => {
    expect(xlsxRows(small({ sheet: { at: 0x7fffffff } }))).toBeNull();
    expect(xlsxRows(small({ sheet: { at: 3 } }))).toBeNull();
  });
  it("an entry whose stated compressed size runs past the file", () => {
    expect(xlsxRows(small({ sheet: { csize: 0x00ffffff } }))).toBeNull();
  });
  it("a method other than stored or deflated", () => {
    expect(xlsxRows(small({ sheet: { method: 12 } }))).toBeNull();
  });
  it("a shared-string cell whose index is not in the shared strings", () => {
    const rows = zip([
      { name: "xl/sharedStrings.xml", data: SMALL_SST },
      { name: "xl/worksheets/sheet1.xml", data: sheet(`<row r="1"><c r="A1" t="s"><v>7</v></c></row>`) },
    ]);
    expect(xlsxRows(rows)).toBeNull();
  });
  it("a sheet whose cells, its padding counted, would pass a million: refused before the padded rows are built", () => {
    /** `n` rows, each one empty cell in the last column (XFD): 16,384 cells a row once padded */
    const far = (n: number): Uint8Array => zip([{
      name: "xl/worksheets/sheet1.xml",
      data: sheet(Array.from({ length: n }, (_, i) => `<row r="${i + 1}"><c r="XFD${i + 1}"/></row>`).join("")),
    }]);
    expect(XLSX_MAX_CELLS).toBe(1_000_000);
    // 61 such rows hold 999,424 cells and read; 62 hold 1,015,808 and do not
    expect(xlsxRows(far(61))?.length).toBe(61);
    expect(xlsxRows(far(62))).toBeNull();
    // ten thousand would hold 163,840,000 once padded: the answer comes at the 62nd row, before any of that is built
    const many = far(10_000);
    const t0 = performance.now();
    expect(xlsxRows(many)).toBeNull();
    expect(performance.now() - t0).toBeLessThan(1_000);
  });
  it("a sheet or its shared strings holding a tag that is never closed, at the entry bound, refused in well under a second", () => {
    /** a start tag repeated with no close, filling an entry to just under the bound (it deflates to a few KB, far inside the file bound):
     * a lazy match that went on to the end from each one would read the entry once for every tag, many minutes at this size */
    const unclosed = (tag: string, room = 400): string => `<${tag}>`.repeat(Math.floor((XLSX_MAX_ENTRY_BYTES - room) / (tag.length + 2)));
    const ofSheet = (rows: string): Uint8Array => zip([{ name: "xl/worksheets/sheet1.xml", data: sheet(rows) }]);
    const ofStrings = (items: string): Uint8Array => zip([
      { name: "xl/sharedStrings.xml", data: `<?xml version="1.0" encoding="UTF-8"?><sst ${NS}>${items}</sst>` },
      { name: "xl/worksheets/sheet1.xml", data: SMALL_SHEET },
    ]);
    const cases: Array<[string, Uint8Array]> = [
      ["rows", ofSheet(unclosed("row"))],
      ["cells", ofSheet(`<row r="1">${unclosed("c")}</row>`)],
      ["a cell's value", ofSheet(`<row r="1"><c r="A1">${unclosed("v")}</c></row>`)],
      ["shared strings", ofStrings(unclosed("si"))],
      ["a shared string's texts", ofStrings(`<si>${unclosed("t")}</si>`)],
      ["a shared string's readings", ofStrings(`<si>${unclosed("rPh")}</si>`)],
    ];
    for (const [what, bytes] of cases) {
      expect(bytes.length, what).toBeLessThan(XLSX_MAX_FILE_BYTES);
      const t0 = performance.now();
      expect(xlsxRows(bytes), what).toBeNull();
      expect(performance.now() - t0, what).toBeLessThan(1_000);
    }
  });
});
