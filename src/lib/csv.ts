/** A CSV download that Excel opens correctly. Text that Excel would run as a formula is made harmless. */
export function csvText(rows: Record<string, unknown>[]) {
  if (!rows.length) return "";
  const cols = Object.keys(rows[0]), esc = (v: unknown) => { let s = v == null ? "" : String(v); if (/^[=+@\t\r]/.test(s) || (/^-/.test(s) && isNaN(Number(s)))) s = `'${s}`; return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return "\uFEFF" + [cols.map(esc).join(","), ...rows.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\r\n");
}
export const csvResponse = (rows: Record<string, unknown>[], name: string) => new Response(csvText(rows), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${name.replace(/[^\w.-]/g, "_")}.csv"`, "cache-control": "private, no-store" } });
