/** The Excel template of each kind: the sheet to fill, and a second sheet that explains every column. Used in the browser. */
import { LOOK, writeWorkbook, type SheetCell } from "@/lib/xlsx";
import { MAX_ROWS, type UploadColumn, type UploadKind } from "./kinds";

const MONEY = new Set(["debit", "credit", "amount", "basic", "limit", "value", "residual", "applied"]);
const NUMBER = new Set(["cost", "life", "rate", "taxRate", "qty", "price", "stw", "above", "makes", "scrap", "hours", "labour", "overhead", "pfEmployee", "pfEmployer", "taxable", "taxPaid", "gratuityHeld", "days", "retail", "reorder"]);
/** Everything else is Text, so that Excel keeps leading zeros and long numbers such as CNIC and IBAN as typed. */
const look = (c: UploadColumn) => (c.type === "date" ? LOOK.date : MONEY.has(c.key) ? LOOK.money : c.type === "number" || NUMBER.has(c.key) || c.label === "Income tax withheld" ? LOOK.number : LOOK.text);
const serial = (iso: string) => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 86_400_000);
const cell = (c: UploadColumn, v: string): SheetCell => { if (!v) return null; const l = look(c); return { v: l === LOOK.date ? serial(v) : l !== LOOK.text && /^\d+(\.\d+)?$/.test(v) ? Number(v) : v, look: l }; };

/** Headings and an example. Rows with a cell that says EXAMPLE are never imported. */
export function templateFile(def: UploadKind): Uint8Array<ArrayBuffer> {
  const cols = def.columns, text = (v: string): SheetCell => ({ v, look: LOOK.wrap }), head = (v: string, needed = true): SheetCell => ({ v, look: needed ? LOOK.needed : LOOK.optional });
  return writeWorkbook([
    {
      name: def.label, depth: (def.max ?? MAX_ROWS) + 1, columns: cols.map((c) => ({ width: Math.min(38, Math.max(14, c.label.length + 4, c.example.length + 3)), look: look(c), options: c.options })),
      rows: [cols.map((c) => head(c.label, !!c.required)), cols.map((c) => cell(c, c.example)), ...(def.more ?? []).map((m) => cols.map((c) => cell(c, m[c.key] ?? "")))],
    },
    {
      name: "How to fill", columns: [{ width: 34 }, { width: 12 }, { width: 80 }],
      rows: [["Column", "Needed", "What to write"].map((v) => head(v)), ...cols.map((c) => [text(c.label), text(c.required ? "Yes" : "No"), text(c.hint ?? "")]), [],
        ...[def.note, "Dark blue headings are needed. Light blue ones may stay blank.", "The rows that say EXAMPLE only show how to fill the sheet. They are never uploaded, so type over them or delete them.", "Keep the headings in the first row. Save the file and upload it as it is."].map((v) => [text(""), text(""), text(v)])],
    },
  ]);
}
