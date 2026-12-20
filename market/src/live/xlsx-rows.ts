/** XLSX ROWS: the first sheet of an xlsx file as rows of cell texts, for State Street's daily fund files (flows-us.ts). An xlsx is a zip:
 * this reads its end record and central directory to find two entries, `xl/sharedStrings.xml` and the lowest-numbered `xl/worksheets/sheetN.xml`,
 * inflates them with node:zlib, and reads the sheet's rows, each cell's text at its column (a shared string resolved, an inline string's
 * text, a number as it is written). Nothing else of the format is read: no workbook, no styles, no dates turned from serials. The XML is
 * read once through, each element found by searching on from where the last ended (no pattern that goes back over the text), and a tag
 * that is never closed is not such a file. The file is bounded at 2 MB, each entry at 8 MB inflated and the rows at a million cells,
 * padding counted; past a bound, a zip64 file, an encrypted entry, a size or an offset that does not check out against the bytes, or a
 * checksum that does not match, and the answer is null, as it is for anything that is not such a file. No dependency. */
import { crc32, inflateRawSync } from "node:zlib";

/** the most bytes a file may have */
export const XLSX_MAX_FILE_BYTES = 2_000_000;
/** the most bytes an entry may inflate to, unless the caller says otherwise */
export const XLSX_MAX_ENTRY_BYTES = 8_000_000;
/** the most columns a sheet has (XFD) */
const MAX_COLUMNS = 16_384;
/** the most cells the rows may hold in all, a missing cell's padding counted (an 8 MB sheet of far columns would otherwise pad billions) */
export const XLSX_MAX_CELLS = 1_000_000;

const END = 0x06054b50;
const END_ZIP64_LOCATOR = 0x07064b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const STORED = 0;
const DEFLATED = 8;
/** general-purpose flag bit 0: the entry is encrypted */
const ENCRYPTED = 0x0001;

/** an entry as the central directory states it */
interface Entry { name: string; method: number; flags: number; crc: number; packed: number; size: number; at: number }

/** thrown inside the reader for a file it does not take; the reader answers null for it (and for anything else thrown) */
class NotXlsx extends Error {}
function notXlsx(): never { throw new NotXlsx(); }

/** the zip's entries from its central directory, every offset and size checked against the bytes, and where the directory starts (every
 * entry's data lies before it); zip64 and multi-disk zips are not read */
function directoryOf(bytes: Uint8Array): { entries: Entry[]; cdAt: number } {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // the end record is the last 22 bytes and a comment of the length it states: the comment must end the file
  let end = -1;
  for (let p = bytes.length - 22; p >= 0 && p >= bytes.length - 22 - 0xffff; p--) {
    if (v.getUint32(p, true) === END && p + 22 + v.getUint16(p + 20, true) === bytes.length) { end = p; break; }
  }
  if (end < 0) notXlsx();
  if (end >= 20 && v.getUint32(end - 20, true) === END_ZIP64_LOCATOR) notXlsx();
  const disk = v.getUint16(end + 4, true), cdDisk = v.getUint16(end + 6, true);
  const here = v.getUint16(end + 8, true), count = v.getUint16(end + 10, true);
  const cdSize = v.getUint32(end + 12, true), cdAt = v.getUint32(end + 16, true);
  if (disk !== 0 || cdDisk !== 0 || here !== count) notXlsx();
  if (count === 0xffff || cdSize === 0xffffffff || cdAt === 0xffffffff) notXlsx();
  if (cdAt + cdSize > end) notXlsx();
  const entries: Entry[] = [];
  const names = new TextDecoder("utf-8");
  let p = cdAt;
  for (let i = 0; i < count; i++) {
    if (p + 46 > cdAt + cdSize || v.getUint32(p, true) !== CENTRAL) notXlsx();
    const nameLength = v.getUint16(p + 28, true), extra = v.getUint16(p + 30, true), comment = v.getUint16(p + 32, true);
    const next = p + 46 + nameLength + extra + comment;
    if (next > cdAt + cdSize) notXlsx();
    const packed = v.getUint32(p + 20, true), size = v.getUint32(p + 24, true), at = v.getUint32(p + 42, true);
    if (packed === 0xffffffff || size === 0xffffffff || at === 0xffffffff) notXlsx();
    entries.push({
      name: names.decode(bytes.subarray(p + 46, p + 46 + nameLength)),
      flags: v.getUint16(p + 8, true), method: v.getUint16(p + 10, true), crc: v.getUint32(p + 16, true), packed, size, at,
    });
    p = next;
  }
  return { entries, cdAt };
}

/** an entry's bytes: its local header found where the directory says and its data inside the file, inflated to exactly the stated size
 * (never past it) and matching its checksum */
function contentOf(bytes: Uint8Array, e: Entry, cdAt: number): Uint8Array {
  if (e.flags & ENCRYPTED) notXlsx();
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (e.at + 30 > cdAt || v.getUint32(e.at, true) !== LOCAL) notXlsx();
  const start = e.at + 30 + v.getUint16(e.at + 26, true) + v.getUint16(e.at + 28, true);
  if (start + e.packed > cdAt) notXlsx();
  const data = bytes.subarray(start, start + e.packed);
  let out: Uint8Array;
  if (e.method === STORED) out = data;
  else if (e.method === DEFLATED) out = e.size === 0 ? new Uint8Array() : inflateRawSync(data, { maxOutputLength: e.size });
  else return notXlsx();
  if (out.length !== e.size || crc32(out) !== e.crc) notXlsx();
  return out;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'" };
/** XML text with its five named entities and its character references turned back */
function unescape(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g, (all, e: string) => {
    if (e[0] !== "#") return ENTITIES[e] ?? all;
    const code = e[1] === "x" ? Number.parseInt(e.slice(2), 16) : Number.parseInt(e.slice(1), 10);
    return code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });
}
/** a character a tag's name may go on with (as a pattern's `\b` reads a word): `<rows` is not a `<row` */
const NAME_GOES_ON = /[A-Za-z0-9_]/;
/** one element: its start tag's text after the name (up to its `>`, the `/` of an empty element left out), its body ("" for an empty
 * element), and where it starts and where it ends (just past its close) */
interface Element { attrs: string; body: string; start: number; end: number }
/** THE ELEMENTS named `tag` in `xml`, in order, found with indexOf: each search goes on from where the element before it ended, so the text
 * is read once through whatever it holds (a pattern with a lazy body would go on to the end from every start tag it could not close). A
 * start tag without its `>`, or an element without its close, is not such a file. Elements of one name do not nest in a sheet or in its
 * shared strings. */
function* elements(xml: string, tag: string): Generator<Element> {
  const open = `<${tag}`, close = `</${tag}>`;
  let from = 0;
  for (;;) {
    const start = xml.indexOf(open, from);
    if (start < 0) return;
    const named = start + open.length;
    if (named < xml.length && NAME_GOES_ON.test(xml[named]!)) { from = named; continue; }
    const gt = xml.indexOf(">", named);
    if (gt < 0) notXlsx();
    if (xml[gt - 1] === "/") {
      yield { attrs: xml.slice(named, gt - 1), body: "", start, end: gt + 1 };
      from = gt + 1;
      continue;
    }
    const shut = xml.indexOf(close, gt + 1);
    if (shut < 0) notXlsx();
    yield { attrs: xml.slice(named, gt), body: xml.slice(gt + 1, shut), start, end: shut + close.length };
    from = shut + close.length;
  }
}
/** the body of the first element named `tag` in `xml`, or "" when there is none */
function firstBody(xml: string, tag: string): string {
  const e = elements(xml, tag).next();
  return e.done ? "" : e.value.body;
}

/** the text of a string item (`<si>` or `<is>`): its `<t>`s joined, a rich string's runs as one, its phonetic reading (`<rPh>`) left out */
function textOf(item: string): string {
  let bare = "", from = 0;
  for (const reading of elements(item, "rPh")) {
    bare += item.slice(from, reading.start);
    from = reading.end;
  }
  bare += item.slice(from);
  let out = "";
  for (const t of elements(bare, "t")) out += unescape(t.body);
  return out;
}
/** an attribute's value from a start tag's attributes, or null */
function attr(attrs: string, name: string): string | null {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(attrs);
  return m ? (m[1] ?? m[2] ?? "") : null;
}
/** a cell reference's column, from 0 (`A4` is 0, `AA4` is 26); null when the reference is not one */
function columnOf(ref: string): number | null {
  const m = /^([A-Z]{1,3})[0-9]+$/.exec(ref);
  if (!m) return null;
  let n = 0;
  for (const ch of m[1]!) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** the shared strings, in order */
function sharedStrings(xml: string): string[] {
  return Array.from(elements(xml, "si"), (si) => textOf(si.body));
}
/** the sheet's rows in order: each cell's text at its column, a missing cell an empty string; past XLSX_MAX_CELLS cells in all (the padding
 * counted, before it is built) the sheet is not read */
function sheetRows(xml: string, strings: readonly string[]): string[][] {
  const data = elements(xml, "sheetData").next();
  if (data.done) return notXlsx();
  const rows: string[][] = [];
  /** the cells the rows before this one hold */
  let held = 0;
  for (const r of elements(data.value.body, "row")) {
    const row: string[] = [];
    for (const c of elements(r.body, "c")) {
      const ref = attr(c.attrs, "r");
      const col = ref === null ? row.length : columnOf(ref);
      if (col === null || col >= MAX_COLUMNS || col < row.length) notXlsx();
      if (held + col + 1 > XLSX_MAX_CELLS) notXlsx();
      const type = attr(c.attrs, "t");
      let text: string;
      if (type === "inlineStr") text = textOf(firstBody(c.body, "is"));
      else {
        const value = unescape(firstBody(c.body, "v"));
        if (type === "s") {
          if (!/^[0-9]+$/.test(value) || Number(value) >= strings.length) notXlsx();
          text = strings[Number(value)]!;
        } else text = value;
      }
      while (row.length < col) row.push("");
      row.push(text);
    }
    rows.push(row);
    held += row.length;
  }
  return rows;
}

/** THE FIRST SHEET'S ROWS as cell texts (shared strings resolved, a missing cell an empty string), or null for anything that is not such a
 * file. `maxEntryBytes` bounds each entry read (8 MB unless the caller says otherwise); both entries' stated sizes are checked before
 * either is inflated. The first sheet is the lowest-numbered `xl/worksheets/sheetN.xml`. */
export function xlsxRows(bytes: Uint8Array, o: { maxEntryBytes?: number } = {}): string[][] | null {
  const bound = o.maxEntryBytes ?? XLSX_MAX_ENTRY_BYTES;
  if (bytes.length > XLSX_MAX_FILE_BYTES || bytes.length < 22) return null;
  try {
    const { entries, cdAt } = directoryOf(bytes);
    let sheet: Entry | undefined;
    let sheetNumber = Number.POSITIVE_INFINITY;
    for (const e of entries) {
      const m = /^xl\/worksheets\/sheet([0-9]+)\.xml$/.exec(e.name);
      if (m && Number(m[1]) < sheetNumber) { sheet = e; sheetNumber = Number(m[1]); }
    }
    if (!sheet) return null;
    const strings = entries.find((e) => e.name === "xl/sharedStrings.xml");
    if (sheet.size > bound || (strings && strings.size > bound)) return null;
    const text = new TextDecoder("utf-8");
    const shared = strings ? sharedStrings(text.decode(contentOf(bytes, strings, cdAt))) : [];
    return sheetRows(text.decode(contentOf(bytes, sheet, cdAt)), shared);
  } catch {
    return null;
  }
}
