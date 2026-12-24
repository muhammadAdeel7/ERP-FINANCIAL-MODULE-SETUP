/** Excel workbooks (.xlsx), read and written without any library. An .xlsx file is a zip of XML parts. Works in the browser and in Node. */

// ── Zip ──────────────────────────────────────────────────────────────────────────────────────────────
const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
const crc32 = (b: Uint8Array) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

/** Pack files into a zip, uncompressed: templates are small. */
export function zip(files: Record<string, string>): Uint8Array<ArrayBuffer> {
  const enc = new TextEncoder(), parts: Uint8Array[] = [], dir: Uint8Array[] = []; let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const n = enc.encode(name), data = enc.encode(text), crc = crc32(data);
    // The 26 bytes that the local header and the directory entry share: version, flags (UTF-8 names), method, time, date, crc, sizes, name length, extra length.
    const common = new DataView(new ArrayBuffer(26)); common.setUint16(0, 20, true); common.setUint16(2, 0x0800, true); common.setUint16(8, 0x5c21, true); common.setUint32(10, crc, true); common.setUint32(14, data.length, true); common.setUint32(18, data.length, true); common.setUint16(22, n.length, true);
    const c = new Uint8Array(common.buffer), local = new Uint8Array(30 + n.length), entry = new Uint8Array(46 + n.length), e = new DataView(entry.buffer);
    local.set([0x50, 0x4b, 3, 4]); local.set(c, 4); local.set(n, 30); entry.set([0x50, 0x4b, 1, 2, 20, 0]); entry.set(c, 6); e.setUint32(42, at, true); entry.set(n, 46);
    parts.push(local, data); dir.push(entry); at += local.length + data.length;
  }
  const size = dir.reduce((a, x) => a + x.length, 0), end = new Uint8Array(22), v = new DataView(end.buffer); end.set([0x50, 0x4b, 5, 6]); v.setUint16(8, dir.length, true); v.setUint16(10, dir.length, true); v.setUint32(12, size, true); v.setUint32(16, at, true);
  const out = new Uint8Array(at + size + 22); let p = 0; for (const x of [...parts, ...dir, end]) { out.set(x, p); p += x.length; } return out;
}

/** The most one part may unpack to, so that a small crafted file cannot fill the memory. */
const MAX_PART = 100 * 1024 * 1024;
async function inflate(b: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  const r = new Blob([b]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader(), got: Uint8Array[] = []; let n = 0;
  for (;;) { const { done, value } = await r.read(); if (done) break; n += value.length; if (n > MAX_PART) { await r.cancel(); throw new Error("too large"); } got.push(value); }
  const out = new Uint8Array(n); let p = 0; for (const x of got) { out.set(x, p); p += x.length; } return out;
}
/** Returns a reader of the parts of a zip, or throws when it is not a sound zip. */
function unzip(b: Uint8Array<ArrayBuffer>): (name: string) => Promise<string | null> {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength); let end = b.length - 22; while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--; if (end < 0) throw new Error("not a zip");
  const found = new Map<string, { method: number; size: number; at: number }>(), dec = new TextDecoder(); let p = v.getUint32(end + 16, true);
  for (let i = v.getUint16(end + 10, true); i > 0; i--) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error("bad zip"); const n = v.getUint16(p + 28, true);
    found.set(dec.decode(b.subarray(p + 46, p + 46 + n)).replace(/\\/g, "/").toLowerCase(), { method: v.getUint16(p + 10, true), size: v.getUint32(p + 20, true), at: v.getUint32(p + 42, true) }); p += 46 + n + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return async (name) => {
    const f = found.get(name.toLowerCase()); if (!f) return null; const from = f.at + 30 + v.getUint16(f.at + 26, true) + v.getUint16(f.at + 28, true), data = b.slice(from, from + f.size);
    if (f.method !== 0 && f.method !== 8) throw new Error("unknown compression"); return dec.decode(f.method ? await inflate(data) : data);
  };
}

// ── Reading ──────────────────────────────────────────────────────────────────────────────────────────
const ENTITY: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const plain = (s: string) => s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (m, h, d, n) => (h ? String.fromCodePoint(parseInt(h, 16)) : d ? String.fromCodePoint(Number(d)) : ENTITY[n] ?? m)).replace(/_x([0-9A-F]{4})_/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
const attr = (tag: string, name: string) => { const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag); return m ? plain(m[1] ?? m[2]) : null; };
/** Every element with this name: its attributes and what is inside. Some programs put a prefix before the names, as in x:row. */
function* each(xml: string, name: string): Generator<{ a: string; body: string }> {
  const re = new RegExp(`<((?:\\w+:)?)${name}(\\s(?:[^>"']|"[^"]*"|'[^']*')*?)?(/)?>`, "g"); let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) { if (m[3]) { yield { a: m[2] ?? "", body: "" }; continue; } const close = `</${m[1]}${name}>`, to = xml.indexOf(close, re.lastIndex); if (to < 0) return; yield { a: m[2] ?? "", body: xml.slice(re.lastIndex, to) }; re.lastIndex = to + close.length; }
}
const words = (xml: string) => { let s = ""; for (const t of each(xml.replace(/<((?:\w+:)?)rPh[\s>][\s\S]*?<\/\1rPh>/g, ""), "t")) s += plain(t.body); return s; };

type Format = "date" | "percent" | { zeros: number } | null;
/** What a number format means for us: dates and percentages are stored as bare numbers, and 00000 shows leading zeros. */
function format(id: number, code: string | undefined): Format {
  if ((id >= 14 && id <= 17) || id === 22 || (id >= 27 && id <= 36) || (id >= 50 && id <= 58)) return "date"; if (id === 9 || id === 10) return "percent"; if (!code) return null;
  const c = code.split(";")[0].replace(/"[^"]*"|\\.|_.|\*.|\[[^\]]*\]/g, ""); if (/[yd]/i.test(c) || /mmm/i.test(c)) return "date"; if (c.includes("%")) return "percent"; return /^0{2,}$/.test(c) ? { zeros: c.length } : null;
}
/** Excel keeps 15 digits, but the file may say 0.30000000000000004. Never in the 1E+15 form. */
const tidy = (n: number) => { const s = String(Number(n.toPrecision(15))); return /e/i.test(s) ? n.toLocaleString("en", { useGrouping: false, maximumFractionDigits: 15 }) : s; };
function shown(raw: string, f: Format, from1904: boolean): string {
  const n = Number(raw); if (!raw.trim() || !Number.isFinite(n)) return raw;
  if (f === "date" && n >= 1) { const day = Math.floor(n) + (from1904 ? 1462 : n < 60 ? 1 : 0), d = new Date(Date.UTC(1899, 11, 30) + day * 86_400_000); return Number.isNaN(d.getTime()) ? raw : d.toISOString().slice(0, 10); }
  if (f === "percent") return `${tidy(n * 100)}%`; const s = tidy(n); return f && typeof f === "object" && /^\d+$/.test(s) ? s.padStart(f.zeros, "0") : s;
}
const column = (ref: string) => { let n = 0; for (const c of ref) { const x = c.charCodeAt(0) - 64; if (x < 1 || x > 26) break; n = n * 26 + x; } return n - 1; };

/** The first sheet that has something in it, hidden ones left out. rows[i] is row i + 1 in Excel. Returns null when this is not an Excel workbook. */
export async function readWorkbook(bytes: Uint8Array<ArrayBuffer>): Promise<{ sheet: string; sheets: number; rows: string[][] } | null> {
  let part: (name: string) => Promise<string | null>; try { part = unzip(bytes); } catch { return null; }
  const book = await part("xl/workbook.xml"), rels = await part("xl/_rels/workbook.xml.rels"); if (!book || !rels) return null;
  const target = new Map<string, string>(); for (const r of each(rels, "Relationship")) { const t = attr(r.a, "Target") ?? ""; target.set(attr(r.a, "Id") ?? "", t.startsWith("/") ? t.slice(1) : `xl/${t.replace(/^\.\//, "")}`); }
  const shared: string[] = []; for (const s of each((await part("xl/sharedStrings.xml")) ?? "", "si")) shared.push(words(s.body));
  const styles = (await part("xl/styles.xml")) ?? "", codes = new Map<number, string>(), formats: Format[] = [];
  for (const f of each(styles, "numFmt")) codes.set(Number(attr(f.a, "numFmtId")), attr(f.a, "formatCode") ?? "");
  for (const x of each(styles, "cellXfs")) for (const f of each(x.body, "xf")) { const id = Number(attr(f.a, "numFmtId") ?? 0); formats.push(format(id, codes.get(id))); }
  const from1904 = [...each(book, "workbookPr")].some((w) => /^(1|true)$/.test(attr(w.a, "date1904") ?? "")), all = [...each(book, "sheet")].filter((s) => !/hidden/i.test(attr(s.a, "state") ?? ""));
  let first: { sheet: string; sheets: number; rows: string[][] } | null = null;
  for (const s of all) {
    const id = /(?:^|\s)\w+:id\s*=\s*["']([^"']*)["']/.exec(s.a)?.[1] ?? "", xml = await part(target.get(id) ?? ""); if (xml === null) continue;
    const rows: string[][] = []; let at = 0;
    for (const r of each(xml, "row")) {
      at = Number(attr(r.a, "r") ?? at + 1); const row: string[] = []; let col = -1;
      for (const c of each(r.body, "c")) {
        const ref = attr(c.a, "r"); col = ref ? column(ref) : col + 1; const type = attr(c.a, "t") ?? "n"; let v = "";
        if (type === "inlineStr") v = words(c.body); else { const raw = [...each(c.body, "v")][0]?.body ?? ""; v = type === "s" ? shared[Number(raw)] ?? "" : type === "b" ? (raw === "1" ? "TRUE" : "FALSE") : type === "d" ? raw.slice(0, 10) : type === "n" ? shown(raw, formats[Number(attr(c.a, "s") ?? 0)] ?? null, from1904) : plain(raw); }
        if (v.trim()) { while (row.length < col) row.push(""); row[col] = v; }
      }
      if (row.length) { while (rows.length < at - 1) rows.push([]); rows[at - 1] = row; }
    }
    const got = { sheet: attr(s.a, "name") ?? "", sheets: all.length, rows }; if (rows.length) return got; first ??= got;
  }
  return first;
}
/** Rows as CSV text, blank rows included, so the row numbers stay those of Excel. */
export const toCsv = (rows: string[][]) => rows.map((r) => r.map((v) => (/[",;\t\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join(",")).join("\r\n");

// ── Writing ──────────────────────────────────────────────────────────────────────────────────────────
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
const letter = (i: number): string => (i >= 26 ? letter(Math.floor(i / 26) - 1) : "") + String.fromCharCode(65 + (i % 26));
/** The looks a cell can have, as positions in cellXfs below. */
export const LOOK = { normal: 0, needed: 1, optional: 2, text: 3, date: 4, number: 5, money: 6, wrap: 7 } as const;
export type SheetCell = { v: string | number; look: number } | null;
export type Sheet = { name: string; rows: SheetCell[][]; /** Width in characters, and how cells typed later behave. */ columns: { width: number; look?: number; options?: readonly string[] }[]; /** Rows the drop-down lists reach down to. */ depth?: number };

const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', MAIN = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"', R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", PKG = "http://schemas.openxmlformats.org/package/2006";
const xf = (fmt: number, font = 0, fill = 0, more = "") => `<xf numFmtId="${fmt}" fontId="${font}" fillId="${fill}" borderId="0" xfId="0"${fmt ? ' applyNumberFormat="1"' : ""}${font ? ' applyFont="1"' : ""}${fill ? ' applyFill="1"' : ""}${more ? ` applyAlignment="1">${more}</xf>` : "/>"}`;
const MID = '<alignment vertical="center"/>', font = (color: string, bold = false) => `<font>${bold ? "<b/>" : ""}<sz val="11"/><color rgb="${color}"/><name val="Calibri"/><family val="2"/></font>`, fill = (c: string) => `<fill><patternFill patternType="solid"><fgColor rgb="${c}"/><bgColor indexed="64"/></patternFill></fill>`;
const STYLES = `${X}<styleSheet ${MAIN}><numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/></numFmts><fonts count="3">${font("FF1F2937")}${font("FFFFFFFF", true)}${font("FF24477A", true)}</fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${fill("FF24477A")}${fill("FFDCE6F2")}</fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="8">${xf(0)}${xf(49, 1, 2, MID)}${xf(49, 2, 3, MID)}${xf(49)}${xf(164)}${xf(0)}${xf(4)}${xf(49, 0, 0, '<alignment vertical="top" wrapText="1"/>')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

function sheetXml(s: Sheet, first: boolean): string {
  const cols = s.columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width}"${c.look ? ` style="${c.look}"` : ""} customWidth="1"/>`).join("");
  const rows = s.rows.map((r, y) => `<row r="${y + 1}"${y ? "" : ' ht="24" customHeight="1"'}>${r.map((c, x) => (!c || c.v === "" ? "" : typeof c.v === "number" ? `<c r="${letter(x)}${y + 1}" s="${c.look}"><v>${c.v}</v></c>` : `<c r="${letter(x)}${y + 1}" s="${c.look}" t="inlineStr"><is><t xml:space="preserve">${esc(c.v)}</t></is></c>`)).join("")}</row>`).join("");
  // A list typed into the rule itself is split at commas and may have 255 characters. It suggests; other spellings are still allowed.
  const lists = s.columns.flatMap((c, i) => { const o = c.options?.join(",") ?? ""; return o && o.length <= 255 && !c.options!.some((v) => v.includes(",")) ? [`<dataValidation type="list" allowBlank="1" sqref="${letter(i)}2:${letter(i)}${s.depth ?? 1000}"><formula1>"${esc(o)}"</formula1></dataValidation>`] : []; });
  const last = letter(s.columns.length - 1);
  return `${X}<worksheet ${MAIN}><sheetViews><sheetView${first ? ' tabSelected="1"' : ""} workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>${cols}</cols><sheetData>${rows}</sheetData>${lists.length ? `<dataValidations count="${lists.length}">${lists.join("")}</dataValidations>` : ""}<pageMargins left="0.5" right="0.5" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><ignoredErrors><ignoredError sqref="A1:${last}${s.depth ?? 1000}" numberStoredAsText="1"/></ignoredErrors></worksheet>`;
}
export function writeWorkbook(sheets: Sheet[]): Uint8Array<ArrayBuffer> {
  const name = (s: string) => esc(s.replace(/[[\]:*?/\\]/g, " ").slice(0, 31)), type = (p: string, t: string) => `<Override PartName="${p}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.${t}+xml"/>`;
  return zip({
    "[Content_Types].xml": `${X}<Types xmlns="${PKG}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${type("/xl/workbook.xml", "sheet.main")}${sheets.map((_, i) => type(`/xl/worksheets/sheet${i + 1}.xml`, "worksheet")).join("")}${type("/xl/styles.xml", "styles")}</Types>`,
    "_rels/.rels": `${X}<Relationships xmlns="${PKG}/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `${X}<workbook ${MAIN} xmlns:r="${R}"><bookViews><workbookView activeTab="0"/></bookViews><sheets>${sheets.map((s, i) => `<sheet name="${name(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `${X}<Relationships xmlns="${PKG}/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${R}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="${R}/styles" Target="styles.xml"/></Relationships>`,
    "xl/styles.xml": STYLES, ...Object.fromEntries(sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s, i === 0)])),
  });
}
