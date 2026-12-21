/** CSV exports an accountant or auditor can open in Excel (PDF §4.9). */
import { getCtx } from "@/lib/session";
import { purchaseTaxRegister, salesTaxRegister, trialBalance, withholdingStatement } from "@/domain/reports";

const csv = (rows: Record<string, unknown>[]) => {
  if (!rows.length) return "";
  const cols = Object.keys(rows[0]);
  const esc = (v: unknown) => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return "\uFEFF" + [cols.join(","), ...rows.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\r\n");
};

export async function GET(req: Request, { params }: { params: Promise<{ report: string }> }) {
  const { report } = await params;
  const q = new URL(req.url).searchParams;
  const ctx = await getCtx();
  const period = Number(q.get("period"));
  const j = q.get("j") ?? undefined;
  let rows: Record<string, unknown>[] = [];
  if (report === "sales-register") rows = (await salesTaxRegister(ctx, period, j)).rows;
  else if (report === "purchase-register") rows = (await purchaseTaxRegister(ctx, period, j)).rows;
  else if (report === "withholding") { const s = await withholdingStatement(ctx, period); rows = [...s.byUs, ...s.fromUs].map(({ id: _id, companyId: _c, createdAt: _d, ...r }) => r); }
  else if (report === "trial-balance") rows = (await trialBalance(ctx, q.get("from") ?? "1900-01-01", q.get("to") ?? "2999-12-31", { locationId: q.get("loc") ? Number(q.get("loc")) : null, departmentId: q.get("dept") ? Number(q.get("dept")) : null }))
    .lines.map((l) => ({ code: l.code, account: l.name, class: l.class, opening: l.opening, debit: l.periodDr, credit: l.periodCr, closingDr: l.closingDr, closingCr: l.closingCr }));
  else return new Response("Unknown report", { status: 404 });
  return new Response(csv(rows), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${report}${j ? `-${j}` : ""}.csv"` } });
}
