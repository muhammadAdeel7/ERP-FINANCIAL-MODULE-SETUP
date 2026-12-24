/** CSV exports an accountant or auditor can open in Excel (PDF §4.9). */
import { getCtx } from "@/lib/session";
import { budgetReport } from "@/domain/budgets";
import { listSchedules, type ScheduleKind } from "@/domain/schedules";
import { REGISTERS, register, type RegisterKind } from "@/domain/statements";
import { stockOnHand } from "@/domain/inv/reports";
import { getRun, yearReport } from "@/domain/pay/runs";
import { D } from "@/domain/money";
import { DomainError } from "@/domain/core/errors";
import { isDate } from "@/domain/core/dates";
import { today } from "@/lib/lookups";
import { purchaseTaxRegister, salesTaxRegister, trialBalance, withholdingStatement } from "@/domain/reports";

const csv = (rows: Record<string, unknown>[]) => {
  if (!rows.length) return "";
  const cols = Object.keys(rows[0]);
  const esc = (v: unknown) => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return "\uFEFF" + [cols.map(esc).join(","), ...rows.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\r\n");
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
  else if (report === "stock") { const d = q.get("date"); rows = (await stockOnHand(ctx, isDate(d) ? d : today(), Number(q.get("loc")) || null)).rows.map((r) => ({ code: r.item.code, item: r.item.name, unit: r.item.uom, quantity: r.qty, costOfOne: r.unitCost, value: r.value, where: r.at.map((x) => `${x.location}: ${x.qty}`).join("; ") })); }
  else if (report === "payroll" || report === "salary-bank") {
    const g = await getRun(ctx, Number(q.get("id")) || 0); if (!g || (report === "salary-bank" && g.r.status !== "posted")) return new Response("Payroll not found", { status: 404 });
    if (report === "salary-bank") rows = g.slips.filter((x) => !x.s.paymentId && D(x.s.net).gt(0)).map(({ s, e }) => ({ employee: e.code, name: e.name, bank: e.bankName, iban: e.iban, amount: s.net, reference: `Salary ${g.r.month}` }));
    else {
      const labels = [...new Set(g.lines.map((l) => `${l.kind}|${l.label}`))], title = (k: string) => { const [kind, l] = k.split("|"); return kind === "deduction" ? `less ${l}` : l; };
      rows = g.slips.map(({ s, e, department }) => ({ month: g.r.month, employee: e.code, name: e.name, department, daysPaid: D(s.employedDays).minus(s.unpaidDays).toString(), ...Object.fromEntries(labels.map((k) => [title(k), g.lines.filter((l) => l.slipId === s.id && `${l.kind}|${l.label}` === k).reduce((a, l) => a.plus(l.amount), D(0)).toFixed(2)])), grossPay: s.gross, taxablePay: s.taxable, deductions: s.deductions, netPay: s.net }));
    }
  }
  else if (report === "payroll-year") rows = (await yearReport(ctx, Number(q.get("year")) || 0)).people.map(({ e, ...p }) => ({ employee: e.code, name: e.name, cnic: e.cnic, months: p.months, grossPay: p.gross, taxablePay: p.taxable, incomeTax: p.tax, eobi: p.eobi, sessi: p.sessi, providentFund: p.pf, netPay: p.net, costToCompany: p.cost, gratuityHeldNow: p.gratuity }));
  else if (report === "schedules") {
    const kinds: Record<string, ScheduleKind[]> = { prepaid: ["prepaid", "deferred_revenue"], lease: ["lease"], loan: ["loan", "deposit"] };
    rows = (await listSchedules(ctx, kinds[q.get("kind") ?? ""] ?? Object.values(kinds).flat(), today())).map((r) => ({ number: r.s.number, name: r.s.name, type: r.s.kind, party: r.party, start: r.s.startDate, end: r.s.endDate, amount: r.s.amount, balance: r.balance, dueWithinAYear: r.current, posted: r.posted, entries: r.total, status: r.s.status }));
  } else if (report === "budget" || report === "register") {
    try {
      if (report === "budget") rows = (await budgetReport(ctx, Number(q.get("id")) || 0, Number(q.get("through")) || undefined)).rows.map((r) => ({ code: r.code, account: r.name, department: r.department, budgetToDate: r.budget, actual: r.actual, onOrder: r.committed, variance: r.variance, budgetYear: r.year, forecastYear: r.forecast }));
      else {
        const kind = q.get("kind") ?? "", from = q.get("from"), to = q.get("to"), id = Number(q.get("id")) || null, party = kind === "customer" || kind === "supplier";
        if (!(kind in REGISTERS) || !isDate(from) || !isDate(to)) return new Response("Choose a register and dates.", { status: 400 });
        const r = await register(ctx, kind as RegisterKind, { from: from!, to: to!, accountId: party ? null : id, partyId: party ? id : null, limit: 100_000 });
        rows = r.lines.map((l) => ({ date: l.date, journal: l.number, document: l.docNo, code: l.code, account: l.account, party: l.party, department: l.department, location: l.location, description: l.line || l.journal, debit: l.debit, credit: l.credit, ...(r.running ? { balance: l.balance } : {}) }));
      }
    } catch (e) { if (e instanceof DomainError) return new Response(e.message, { status: 400 }); throw e; }
  }
  else return new Response("Unknown report", { status: 404 });
  return new Response(csv(rows), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${report}${j ? `-${j}` : ""}.csv"` } });
}
