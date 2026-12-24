/** Turns a chosen file into rows of text: an Excel workbook, or a CSV in any of the forms Excel saves. */
import { readWorkbook, toCsv } from "./xlsx";

export async function readRowsFile(f: Blob): Promise<{ text: string; sheet?: string } | { error: string }> {
  const b = new Uint8Array(await f.arrayBuffer()), starts = (...x: number[]) => x.every((v, i) => b[i] === v);
  if (starts(0x50, 0x4b)) {
    const w = await readWorkbook(b).catch(() => null); if (!w) return { error: "This file could not be read as an Excel workbook. In Excel, choose File, Save As, Excel Workbook (.xlsx), and upload that file." };
    if (!w.rows.length) return { error: "This workbook is empty." }; return { text: toCsv(w.rows), sheet: w.sheets > 1 ? w.sheet : undefined };
  }
  if (starts(0xd0, 0xcf)) return { error: "This Excel file is in the old .xls form or has a password. In Excel, remove the password if there is one, choose File, Save As, Excel Workbook (.xlsx), and upload that file." };
  if (starts(0x25, 0x50)) return { error: "This is a PDF. Upload an Excel or CSV file." };
  if (starts(0xff, 0xfe)) return { text: new TextDecoder("utf-16le").decode(b) };
  try { return { text: new TextDecoder("utf-8", { fatal: true }).decode(b) }; } catch { return { text: new TextDecoder("windows-1252").decode(b) }; }
}
