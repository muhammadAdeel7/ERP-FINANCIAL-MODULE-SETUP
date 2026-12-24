/** Bank statement CSV parsing. Pure: safe to use in the browser. */
import { assert } from "../core/errors";
import { D } from "../money";

export interface StatementLineInput { txnDate: string; description: string; reference?: string | null; amount: string }

/**
 * Parse a pasted CSV bank statement. Accepts a header row. Columns: date, description, reference, amount
 * (signed, + deposit / − withdrawal) — or date, description, reference, withdrawal, deposit.
 * Dates as YYYY-MM-DD or DD/MM/YYYY.
 */
export function parseStatementCsv(text: string): StatementLineInput[] {
  const split = (row: string) => {
    const out: string[] = []; let cur = "", q = false;
    for (const ch of row) { if (ch === '"') q = !q; else if (ch === "," && !q) { out.push(cur.trim()); cur = ""; } else cur += ch; }
    out.push(cur.trim()); return out;
  };
  const date = (s: string) => {
    const m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
    if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
    assert(/^\d{4}-\d{2}-\d{2}$/.test(s), `Unrecognised date "${s}". Use YYYY-MM-DD or DD/MM/YYYY.`);
    return s;
  };
  const num = (s: string) => (s ? s.replace(/[,\s]/g, "").replace(/^\((.*)\)$/, "-$1") : "0");
  const rows = text.split(/\r?\n/).map((r) => r.trim()).filter(Boolean).map(split);
  const body = rows.length && !/\d/.test(rows[0][0] ?? "") ? rows.slice(1) : rows;
  return body.map((c, i) => {
    assert(c.length >= 4, `Row ${i + 1}: expected at least 4 columns.`);
    const amount = c.length >= 5 ? D(num(c[4])).minus(D(num(c[3]))) : D(num(c[3]));
    assert(!amount.isNaN(), `Row ${i + 1}: amount is not a number.`);
    return { txnDate: date(c[0]), description: c[1] || "(no description)", reference: c[2] || null, amount: amount.toFixed(2) };
  });
}

