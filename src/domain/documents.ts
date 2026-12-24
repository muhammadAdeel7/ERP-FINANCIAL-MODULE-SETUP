/**
 * Financial documents, prepared automatically from what is recorded: sales tax invoices, credit and
 * debit notes, customer receipts and statements, supplier bills and payment vouchers, withholding
 * tax certificates and journal vouchers. Every document is built into one shape (PrintDoc) so a single
 * layout prints them all, singly or in a batch, and the list can be exported as a register.
 */
import { and, asc, desc, eq, gte, inArray, lte, ne } from "drizzle-orm";
import {
  accounts, apBillLines, apBills, apPaymentAllocations, apPayments, arAdvanceUses, arInvoiceLines, arInvoices, arReceiptAllocations, arReceipts,
  bankAccounts, documentTaxLines, employees, journalLines, journals, parties, payrollRuns, payslips, users, whtCategories, withholdingEntries,
} from "@/db/schema";
import type { Ctx } from "./core/context";
import { D, formatMoney, sum } from "./money";
import { postedFilter } from "./gl/journals";
import { getSlip, monthName } from "./pay/runs";

export type DocKind = "invoice" | "credit-note" | "debit-note" | "receipt" | "statement" | "bill" | "supplier-note" | "payment" | "wht-certificate" | "journal" | "payslip";

/** Every document type, its module (for access) and where its source record lives. */
export const KINDS: Record<DocKind, { label: string; plural: string; module: string; area: "Receivables" | "Payables" | "General ledger" | "Payroll" }> = {
  invoice: { label: "Sales tax invoice", plural: "Sales tax invoices", module: "/ar/invoices", area: "Receivables" },
  "credit-note": { label: "Credit note", plural: "Credit notes", module: "/ar/invoices", area: "Receivables" },
  "debit-note": { label: "Debit note", plural: "Debit notes", module: "/ar/invoices", area: "Receivables" },
  receipt: { label: "Receipt voucher", plural: "Receipt vouchers", module: "/ar/receipts", area: "Receivables" },
  statement: { label: "Customer statement", plural: "Customer statements", module: "/ar/invoices", area: "Receivables" },
  bill: { label: "Purchase invoice voucher", plural: "Purchase invoice vouchers", module: "/ap/bills", area: "Payables" },
  "supplier-note": { label: "Supplier debit / credit note", plural: "Supplier debit and credit notes", module: "/ap/bills", area: "Payables" },
  payment: { label: "Payment voucher", plural: "Payment vouchers", module: "/ap/payments", area: "Payables" },
  "wht-certificate": { label: "Withholding tax certificate", plural: "Withholding tax certificates", module: "/ap/payments", area: "Payables" },
  payslip: { label: "Payslip", plural: "Payslips", module: "/pay/runs", area: "Payroll" },
  journal: { label: "Journal voucher", plural: "Journal vouchers", module: "/gl/journals", area: "General ledger" },
};
export const isKind = (k: string): k is DocKind => k in KINDS;

export type DocRow = { kind: DocKind; id: number; number: string; date: string; party: string | null; amount: string; status: string; extra?: string };
export type DocFilter = { kind?: DocKind; from?: string; to?: string; partyId?: number; includeDrafts?: boolean };

/** All documents that can be printed, newest first. Drafts only when asked for (they print with a DRAFT mark). */
export async function listDocuments(ctx: Ctx, f: DocFilter = {}): Promise<DocRow[]> {
  const want = (k: DocKind) => !f.kind || f.kind === k;
  const rows: DocRow[] = [];
  const { db } = ctx;

  const arKinds = (["invoice", "credit-note", "debit-note"] as const).filter(want);
  if (arKinds.length) {
    const map = { invoice: "invoice", "credit-note": "credit_note", "debit-note": "debit_note" } as const;
    const r = await db.select({ i: arInvoices, p: parties.legalName }).from(arInvoices).innerJoin(parties, eq(parties.id, arInvoices.customerId))
      .where(and(eq(arInvoices.companyId, ctx.companyId), inArray(arInvoices.docType, arKinds.map((k) => map[k])),
        f.includeDrafts ? undefined : ne(arInvoices.status, "draft"),
        f.from ? gte(arInvoices.invoiceDate, f.from) : undefined, f.to ? lte(arInvoices.invoiceDate, f.to) : undefined,
        f.partyId ? eq(arInvoices.customerId, f.partyId) : undefined));
    for (const { i, p } of r) rows.push({ kind: i.docType === "invoice" ? "invoice" : i.docType === "credit_note" ? "credit-note" : "debit-note",
      id: i.id, number: i.number, date: i.invoiceDate, party: p, amount: i.total, status: i.status, extra: i.fbrInvoiceNo ?? undefined });
  }
  if (want("receipt")) {
    const r = await db.select({ r: arReceipts, p: parties.legalName }).from(arReceipts).innerJoin(parties, eq(parties.id, arReceipts.customerId))
      .where(and(eq(arReceipts.companyId, ctx.companyId), f.includeDrafts ? undefined : ne(arReceipts.status, "draft"),
        f.from ? gte(arReceipts.receiptDate, f.from) : undefined, f.to ? lte(arReceipts.receiptDate, f.to) : undefined,
        f.partyId ? eq(arReceipts.customerId, f.partyId) : undefined));
    for (const { r: x, p } of r) rows.push({ kind: "receipt", id: x.id, number: x.number, date: x.receiptDate, party: p, amount: x.amountReceived, status: x.status });
  }
  if (want("statement")) {
    const r = await db.select({ id: parties.id, name: parties.legalName, code: parties.code }).from(parties)
      .where(and(eq(parties.companyId, ctx.companyId), eq(parties.isCustomer, true), f.partyId ? eq(parties.id, f.partyId) : undefined)).orderBy(asc(parties.legalName));
    for (const c of r) rows.push({ kind: "statement", id: c.id, number: `SOA-${c.code}`, date: f.to ?? new Date().toISOString().slice(0, 10), party: c.name, amount: "", status: "as of date" });
  }
  const apKinds = (["bill", "supplier-note"] as const).filter(want);
  if (apKinds.length) {
    const types = apKinds.flatMap((k) => (k === "bill" ? ["bill" as const] : ["debit_note" as const, "credit_note" as const]));
    const r = await db.select({ b: apBills, p: parties.legalName }).from(apBills).innerJoin(parties, eq(parties.id, apBills.vendorId))
      .where(and(eq(apBills.companyId, ctx.companyId), inArray(apBills.docType, types), f.includeDrafts ? undefined : ne(apBills.status, "draft"),
        f.from ? gte(apBills.billDate, f.from) : undefined, f.to ? lte(apBills.billDate, f.to) : undefined, f.partyId ? eq(apBills.vendorId, f.partyId) : undefined));
    for (const { b, p } of r) rows.push({ kind: b.docType === "bill" ? "bill" : "supplier-note", id: b.id, number: b.number, date: b.billDate, party: p,
      amount: b.total, status: b.status, extra: b.supplierInvoiceNo ?? undefined });
  }
  const payKinds = (["payment", "wht-certificate"] as const).filter(want);
  if (payKinds.length) {
    const r = await db.select({ x: apPayments, p: parties.legalName }).from(apPayments).innerJoin(parties, eq(parties.id, apPayments.vendorId))
      .where(and(eq(apPayments.companyId, ctx.companyId), f.includeDrafts ? undefined : eq(apPayments.status, "posted"),
        f.from ? gte(apPayments.paymentDate, f.from) : undefined, f.to ? lte(apPayments.paymentDate, f.to) : undefined, f.partyId ? eq(apPayments.vendorId, f.partyId) : undefined));
    for (const { x, p } of r) {
      if (payKinds.includes("payment")) rows.push({ kind: "payment", id: x.id, number: x.number, date: x.paymentDate, party: p, amount: x.netAmount, status: x.status });
      if (payKinds.includes("wht-certificate") && D(x.whtAmount).gt(0) && x.status === "posted")
        rows.push({ kind: "wht-certificate", id: x.id, number: `WHT-${x.number}`, date: x.paymentDate, party: p, amount: x.whtAmount, status: x.status });
    }
  }
  if (want("payslip") && !f.partyId) {
    const r = await db.select({ s: payslips, r: payrollRuns, n: employees.name, c: employees.code }).from(payslips).innerJoin(payrollRuns, eq(payrollRuns.id, payslips.runId)).innerJoin(employees, eq(employees.id, payslips.employeeId))
      .where(and(eq(payrollRuns.companyId, ctx.companyId), eq(payrollRuns.status, "posted"), f.from ? gte(payrollRuns.journalDate, f.from) : undefined, f.to ? lte(payrollRuns.journalDate, f.to) : undefined));
    for (const x of r) rows.push({ kind: "payslip", id: x.s.id, number: `${x.r.number}/${x.c}`, date: x.r.journalDate, party: x.n, amount: x.s.net, status: x.s.paymentId ? "paid" : "posted", extra: monthName(x.r.month) });
  }
  if (want("journal") && !f.partyId) {
    const r = await db.select().from(journals).where(and(eq(journals.companyId, ctx.companyId), f.includeDrafts ? undefined : postedFilter(),
      f.from ? gte(journals.journalDate, f.from) : undefined, f.to ? lte(journals.journalDate, f.to) : undefined)).orderBy(desc(journals.journalDate)).limit(2000);
    for (const j of r) rows.push({ kind: "journal", id: j.id, number: j.number, date: j.journalDate, party: null, amount: "", status: j.status, extra: j.description });
  }
  return rows.sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number));
}

// ───────────────────────────── One shape for every printed document ─────────────────────────────
export type PrintDoc = {
  kind: DocKind; title: string; number: string; date: string; draft: boolean;
  /** The company whose letterhead the document carries. */
  company?: string;
  /** Left and right address blocks: who issued it, who it is for. */
  parties: { heading: string; name: string; lines: string[] }[];
  meta: [string, string][];
  table: { cols: { label: string; num?: boolean }[]; rows: string[][] };
  totals: [string, string, boolean?][];
  words?: string;
  notes?: string[];
  qr?: string | null;
  signatures: string[];
};

const TAX_NAMES: Record<string, string> = { sales_tax: "Sales tax", further_tax: "Further tax", extra_tax: "Extra tax", fed: "Federal excise duty",
  services_tax: "Sales tax on services", st_withholding: "Sales tax withheld", income_tax_wht: "Income tax withheld", advance_tax: "Advance income tax" };
const taxName = (t: string) => TAX_NAMES[t] ?? t.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
const fmtD = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
const money = (v: Parameters<typeof formatMoney>[0] | null | undefined) => formatMoney(v ?? 0);
const partyLines = (p: { ntn: string | null; strn: string | null; cnic: string | null; address: string | null; province: string | null; email?: string | null; phone?: string | null }) =>
  [p.address, p.ntn && `NTN ${p.ntn}`, p.strn && `STRN ${p.strn}`, p.cnic && `CNIC ${p.cnic}`, p.province && `Province: ${p.province.toUpperCase()}`, p.phone, p.email]
    .filter(Boolean) as string[];

/** "Rupees one hundred twenty-three thousand four hundred fifty-six and paisa 50 only". */
export function amountInWords(v: Parameters<typeof D>[0]): string {
  const n = D(v).abs();
  const rupees = Number(n.floor().toFixed(0));
  const paisa = Number(n.minus(n.floor()).times(100).toFixed(0));
  const ones = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
  const tens = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
  const under1000 = (x: number): string => {
    const h = Math.floor(x / 100), r = x % 100;
    const t = r < 20 ? ones[r] : tens[Math.floor(r / 10)] + (r % 10 ? "-" + ones[r % 10] : "");
    return [h ? `${ones[h]} hundred` : "", t].filter(Boolean).join(" ");
  };
  const scale: [number, string][] = [[1e9, "billion"], [1e6, "million"], [1e3, "thousand"], [1, ""]];
  let rest = rupees; const parts: string[] = [];
  for (const [d, w] of scale) { const q = Math.floor(rest / d); if (q) { parts.push(`${under1000(q)}${w ? " " + w : ""}`); rest -= q * d; } }
  const words = parts.join(" ") || "zero";
  return `Rupees ${words}${paisa ? ` and paisa ${paisa}` : ""} only`.replace(/^./, (c) => c.toUpperCase());
}

async function bankName(ctx: Ctx, id: number | null) {
  if (!id) return "—";
  const [b] = await ctx.db.select().from(bankAccounts).where(eq(bankAccounts.id, id));
  return b ? `${b.name}${b.iban ? ` (${b.iban})` : ""}` : "—";
}
async function party(ctx: Ctx, id: number) {
  const [p] = await ctx.db.select().from(parties).where(and(eq(parties.id, id), eq(parties.companyId, ctx.companyId)));
  return p;
}
async function userName(ctx: Ctx, id: number | null) {
  if (!id) return null;
  const [u] = await ctx.db.select({ n: users.name }).from(users).where(eq(users.id, id));
  return u?.n ?? null;
}

/** Build one document ready to print, or null if it does not exist (or is not of that kind). */
async function build(ctx: Ctx & { company: { legalName: string; ntn: string | null; strn: string | null; provincialRegNo: string | null; province: string } },
  kind: DocKind, id: number, opts: { from?: string; to?: string } = {}): Promise<PrintDoc | null> {
  const co = ctx.company;
  const issuer = { heading: "From", name: co.legalName, lines: [co.ntn && `NTN ${co.ntn}`, co.strn && `STRN ${co.strn}`, co.provincialRegNo && `Provincial reg. ${co.provincialRegNo}`, `Province: ${co.province.toUpperCase()}`].filter(Boolean) as string[] };
  const { db } = ctx;

  if (kind === "invoice" || kind === "credit-note" || kind === "debit-note") {
    const [inv] = await db.select().from(arInvoices).where(and(eq(arInvoices.id, id), eq(arInvoices.companyId, ctx.companyId)));
    const want = { invoice: "invoice", "credit-note": "credit_note", "debit-note": "debit_note" }[kind];
    if (!inv || inv.docType !== want) return null;
    const c = await party(ctx, inv.customerId);
    const lines = await db.select().from(arInvoiceLines).where(eq(arInvoiceLines.invoiceId, id)).orderBy(asc(arInvoiceLines.lineNo));
    const taxes = await db.select().from(documentTaxLines).where(and(eq(documentTaxLines.companyId, ctx.companyId), eq(documentTaxLines.docType, "ar_invoice"), eq(documentTaxLines.docId, id)));
    const taxOf = (lineId: number) => taxes.filter((t) => t.docLineId === lineId && !t.isReverseCharge);
    let original: string | null = null;
    if (inv.originalInvoiceId) { const [o] = await db.select({ n: arInvoices.number, f: arInvoices.fbrInvoiceNo }).from(arInvoices).where(eq(arInvoices.id, inv.originalInvoiceId)); original = o ? `${o.n}${o.f ? ` (FBR ${o.f})` : ""}` : null; }
    const byCode = new Map<string, { label: string; amount: ReturnType<typeof D> }>();
    for (const t of taxes.filter((t) => !t.isReverseCharge)) {
      const k = `${taxName(t.taxType)} @ ${Number(t.rate)}%`;
      byCode.set(k, { label: k, amount: (byCode.get(k)?.amount ?? D(0)).plus(t.amount) });
    }
    return {
      kind, title: kind === "invoice" ? "Sales tax invoice" : kind === "credit-note" ? "Credit note" : "Debit note",
      number: inv.number, date: inv.invoiceDate, draft: inv.status === "draft",
      parties: [issuer, { heading: "Bill to", name: c.legalName, lines: partyLines(c) }],
      meta: ([
        ["Invoice no.", inv.number], ["Date", inv.invoiceDate], ["Due date", inv.dueDate ?? "—"],
        ["FBR invoice no.", inv.fbrInvoiceNo ?? (inv.status === "draft" ? "issued when posted and submitted" : "not yet submitted")],
        ["Place of supply", inv.placeOfSupply?.toUpperCase() ?? "—"], ["Buyer type", c.isSalesTaxRegistered ? "Registered" : "Unregistered"],
        ...(original ? [["Against invoice", original]] : []), ...(inv.reference ? [["Reference", inv.reference]] : []),
      ] as [string, string][]),
      table: {
        cols: [{ label: "#" }, { label: "Description" }, { label: "HS code" }, { label: "Qty", num: true }, { label: "UoM" }, { label: "Rate", num: true },
          { label: "Value excl. tax", num: true }, { label: "Sales tax", num: true }, { label: "Value incl. tax", num: true }],
        rows: lines.map((l) => {
          const tax = sum(taxOf(l.id).map((t) => t.amount));
          return [String(l.lineNo), l.description, l.hsCode ?? "", String(Number(l.quantity)), l.uom ?? "", money(l.unitPrice), money(l.amount), money(tax), money(D(l.amount).plus(tax))];
        }),
      },
      totals: [["Value excluding tax", money(inv.subtotal)], ...[...byCode.values()].map((b) => [b.label, money(b.amount)] as [string, string]),
        [kind === "credit-note" ? "Total credit" : "Total payable", money(inv.total), true]],
      words: amountInWords(inv.total),
      notes: [inv.notes, inv.taxOverrideReason && `Tax entered manually: ${inv.taxOverrideReason}`].filter(Boolean) as string[],
      qr: inv.qrPayload, signatures: ["Prepared by", "Authorised signatory"],
    };
  }

  if (kind === "bill" || kind === "supplier-note") {
    const [b] = await db.select().from(apBills).where(and(eq(apBills.id, id), eq(apBills.companyId, ctx.companyId)));
    if (!b || (kind === "bill") !== (b.docType === "bill")) return null;
    const v = await party(ctx, b.vendorId);
    const bl = await db.select({ l: apBillLines, a: accounts }).from(apBillLines).innerJoin(accounts, eq(accounts.id, apBillLines.accountId)).where(eq(apBillLines.billId, id)).orderBy(asc(apBillLines.lineNo));
    const taxes = await db.select().from(documentTaxLines).where(and(eq(documentTaxLines.companyId, ctx.companyId), eq(documentTaxLines.docType, "ap_bill"), eq(documentTaxLines.docId, id)));
    return {
      kind, title: kind === "bill" ? "Purchase invoice voucher" : b.docType === "debit_note" ? "Debit note to supplier" : "Credit note from supplier",
      number: b.number, date: b.billDate, draft: b.status === "draft",
      parties: [{ heading: "Supplier", name: v.legalName, lines: partyLines(v) }, { ...issuer, heading: "Buyer" }],
      meta: [["Voucher no.", b.number], ["Date", b.billDate], ["Supplier invoice no.", b.supplierInvoiceNo ?? "—"], ["Supplier FBR no.", b.supplierFbrInvoiceNo ?? "—"], ["Due date", b.dueDate ?? "—"],
        ["Supplier ATL status", v.atlStatus ?? "—"]],
      table: {
        cols: [{ label: "#" }, { label: "Description" }, { label: "Account" }, { label: "Qty", num: true }, { label: "Rate", num: true }, { label: "Amount", num: true }, { label: "Tax", num: true }],
        rows: bl.map(({ l, a }) => [String(l.lineNo), l.description, `${a.code} ${a.name}`, String(Number(l.quantity)), money(l.unitPrice), money(l.amount),
          money(sum(taxes.filter((t) => t.docLineId === l.id).map((t) => (t.isReverseCharge ? 0 : t.amount))))]),
      },
      totals: [["Subtotal", money(b.subtotal)], ["Tax", money(b.taxTotal)], ["Total", money(b.total), true], ["Paid", money(b.amountPaid)], ["Balance due", money(D(b.total).minus(b.amountPaid))]],
      words: amountInWords(b.total),
      notes: [b.notes, b.taxOverrideReason && `Tax entered manually: ${b.taxOverrideReason}`].filter(Boolean) as string[],
      signatures: ["Prepared by", "Checked by", "Approved by"],
    };
  }

  if (kind === "payslip") {
    const [run] = await db.select({ id: payslips.runId }).from(payslips).where(eq(payslips.id, id)), g = run && await getSlip(ctx, run.id, id); if (!g || g.run.status !== "posted") return null;
    const { s, e, department } = g.slip, of = (k: string) => g.lines.filter((l) => l.kind === k), pay = of("earning"), off = of("deduction");
    return {
      kind, title: "Payslip", number: `${g.run.number}/${e.code}`, date: g.run.journalDate, draft: false,
      parties: [{ ...issuer, heading: "Employer" }, { heading: "Employee", name: e.name, lines: [e.designation, department, e.cnic && `CNIC ${e.cnic}`].filter(Boolean) as string[] }],
      meta: [["Month", monthName(g.run.month)], ["Employee number", e.code], ["Days paid", `${D(s.employedDays).minus(s.unpaidDays).toString()} of ${s.monthDays}`], ["Bank account", e.iban ? `${e.bankName ?? ""} …${e.iban.slice(-4)}`.trim() : "—"], ...(e.eobiNo ? [["EOBI number", e.eobiNo] as [string, string]] : [])],
      table: { cols: [{ label: "Pay" }, { label: "Amount", num: true }, { label: "Deductions" }, { label: "Deducted", num: true }],
        rows: Array.from({ length: Math.max(pay.length, off.length) }, (_, i) => [pay[i]?.label ?? "", pay[i] ? money(pay[i].amount) : "", off[i]?.label ?? "", off[i] ? money(off[i].amount) : ""]) },
      totals: [["Gross pay", money(s.gross)], ["Less deductions", money(s.deductions)], ["Net pay", money(s.net), true], [`Taxable pay, tax year ${s.calc.taxYear} so far`, money(D(s.calc.earned).plus(s.taxable))], ["Income tax so far", money(D(s.calc.taxSoFar).plus(s.incomeTax))]],
      words: amountInWords(s.net), notes: of("employer").length ? [`Paid by the company on top: ${of("employer").map((l) => `${l.label} ${money(l.amount)}`).join(", ")}.`] : undefined, signatures: ["Prepared by", "Approved by", "Employee"],
    };
  }

  if (kind === "payment" || kind === "wht-certificate") {
    const [p] = await db.select().from(apPayments).where(and(eq(apPayments.id, id), eq(apPayments.companyId, ctx.companyId)));
    if (!p) return null;
    const v = await party(ctx, p.vendorId);
    const alloc = await db.select({ a: apPaymentAllocations, b: apBills }).from(apPaymentAllocations).innerJoin(apBills, eq(apBills.id, apPaymentAllocations.billId)).where(eq(apPaymentAllocations.paymentId, id));
    const wht = await db.select({ w: withholdingEntries, c: whtCategories.name }).from(withholdingEntries).leftJoin(whtCategories, eq(whtCategories.id, withholdingEntries.categoryId))
      .where(and(eq(withholdingEntries.companyId, ctx.companyId), eq(withholdingEntries.paymentId, id)));
    if (kind === "wht-certificate") {
      if (!wht.length || p.status !== "posted") return null;
      const total = sum(wht.map((x) => x.w.amount));
      return {
        kind, title: "Certificate of collection or deduction of tax", number: `WHT-${p.number}`, date: p.paymentDate, draft: false,
        parties: [{ ...issuer, heading: "Withholding agent" }, { heading: "Taxpayer (payee)", name: v.legalName, lines: partyLines(v) }],
        meta: [["Certificate no.", wht[0].w.certificateNo ?? `WHT-${p.number}`], ["Payment", p.number], ["Payment date", p.paymentDate],
          ["Payee ATL status", wht[0].w.payeeAtlStatus ?? v.atlStatus ?? "—"], ["CPR / challan no.", [...new Set(wht.map((x) => x.w.challanNo).filter(Boolean))].join(", ") || "not yet deposited"],
          ["Deposited on", [...new Set(wht.map((x) => x.w.depositedOn).filter(Boolean))].join(", ") || "—"]],
        table: { cols: [{ label: "Section" }, { label: "Nature of payment" }, { label: "Tax" }, { label: "Gross amount", num: true }, { label: "Rate", num: true }, { label: "Tax deducted", num: true }],
          rows: wht.map(({ w, c }) => [w.section ?? "", c ?? "", taxName(w.taxType), money(w.baseAmount), `${Number(w.rate)}%`, money(w.amount)]) },
        totals: [["Total tax deducted", money(total), true]],
        words: amountInWords(total),
        notes: ["Certified that the tax shown above has been deducted and deposited in the Government treasury as stated.",
          "Issued under the Income Tax Ordinance, 2001 and the Sales Tax Act, 1990, as applicable."],
        signatures: ["Authorised signatory"],
      };
    }
    return {
      kind, title: "Payment voucher", number: p.number, date: p.paymentDate, draft: p.status !== "posted",
      parties: [{ ...issuer, heading: "Paid by" }, { heading: "Paid to", name: v.legalName, lines: partyLines(v) }],
      meta: [["Voucher no.", p.number], ["Date", p.paymentDate], ["Bank", await bankName(ctx, p.bankAccountId)], ["Cheque / instrument", p.instrumentNo ?? "—"],
        ["Approved by", (await userName(ctx, p.approvedBy)) ?? "—"], ["Status", p.status.replace(/_/g, " ")]],
      table: { cols: [{ label: "Bill" }, { label: "Supplier invoice" }, { label: "Bill date" }, { label: "Bill total", num: true }, { label: "Paid now", num: true }],
        rows: alloc.map(({ a, b }) => [b.number, b.supplierInvoiceNo ?? "", b.billDate, money(b.total), money(a.amount)]) },
      totals: [["Gross amount", money(p.grossAmount)], ["Less tax withheld", money(p.whtAmount)], ["Net paid", money(p.netAmount), true]],
      words: amountInWords(p.netAmount), signatures: ["Prepared by", "Approved by", "Received by"],
    };
  }

  if (kind === "receipt") {
    const [r] = await db.select().from(arReceipts).where(and(eq(arReceipts.id, id), eq(arReceipts.companyId, ctx.companyId)));
    if (!r) return null;
    const c = await party(ctx, r.customerId);
    const alloc = await db.select({ a: arReceiptAllocations, i: arInvoices }).from(arReceiptAllocations).innerJoin(arInvoices, eq(arInvoices.id, arReceiptAllocations.invoiceId)).where(eq(arReceiptAllocations.receiptId, id));
    const settled = D(r.amountReceived).plus(r.whtDeducted).plus(r.stWithheld);
    const allocated = sum(alloc.map((x) => x.a.amount));
    return {
      kind, title: "Receipt voucher", number: r.number, date: r.receiptDate, draft: r.status === "draft",
      parties: [{ ...issuer, heading: "Received by" }, { heading: "Received from", name: c.legalName, lines: partyLines(c) }],
      meta: [["Receipt no.", r.number], ["Date", r.receiptDate], ["Deposited in", await bankName(ctx, r.bankAccountId)], ["Cheque / instrument", r.instrumentNo ?? "—"],
        ["Tax certificate no.", r.certificateNo ?? "—"]],
      table: { cols: [{ label: "Invoice" }, { label: "FBR no." }, { label: "Invoice date" }, { label: "Invoice total", num: true }, { label: "Settled", num: true }],
        rows: alloc.map(({ a, i }) => [i.number, i.fbrInvoiceNo ?? "", i.invoiceDate, money(i.total), money(a.amount)]) },
      totals: [["Cash received", money(r.amountReceived)], ["Income tax withheld by customer", money(r.whtDeducted)], ["Sales tax withheld by customer", money(r.stWithheld)],
        ["Total settled", money(settled), true], ...(settled.gt(allocated) ? [["Held as advance", money(settled.minus(allocated))] as [string, string]] : [])],
      words: amountInWords(r.amountReceived), signatures: ["Received by", "Cashier"],
    };
  }

  if (kind === "statement") {
    const c = await party(ctx, id);
    if (!c || !c.isCustomer) return null;
    const to = opts.to ?? new Date().toISOString().slice(0, 10);
    const from = opts.from ?? `${Number(to.slice(0, 4)) - (Number(to.slice(5, 7)) >= 7 ? 0 : 1)}-07-01`;
    const inv = await db.select().from(arInvoices).where(and(eq(arInvoices.companyId, ctx.companyId), eq(arInvoices.customerId, id), eq(arInvoices.status, "posted"), lte(arInvoices.invoiceDate, to)));
    const rec = await db.select().from(arReceipts).where(and(eq(arReceipts.companyId, ctx.companyId), eq(arReceipts.customerId, id), ne(arReceipts.status, "draft"), lte(arReceipts.receiptDate, to)));
    const refunds = await db.select({ u: arAdvanceUses, number: arReceipts.number }).from(arAdvanceUses).innerJoin(arReceipts, eq(arReceipts.id, arAdvanceUses.receiptId)).where(and(eq(arReceipts.companyId, ctx.companyId), eq(arReceipts.customerId, id), eq(arAdvanceUses.kind, "refund"), lte(arAdvanceUses.useDate, to)));
    type Mv = { date: string; ref: string; text: string; dr: ReturnType<typeof D>; cr: ReturnType<typeof D> };
    const mv: Mv[] = [
      ...inv.map((i) => ({ date: i.invoiceDate, ref: i.number, text: i.docType === "credit_note" ? "Credit note" : i.docType === "debit_note" ? "Debit note" : `Invoice${i.fbrInvoiceNo ? ` · FBR ${i.fbrInvoiceNo}` : ""}`,
        dr: i.docType === "credit_note" ? D(0) : D(i.total), cr: i.docType === "credit_note" ? D(i.total) : D(0) })),
      ...rec.map((r) => ({ date: r.receiptDate, ref: r.number, text: "Payment received (incl. tax withheld)", dr: D(0), cr: D(r.amountReceived).plus(r.whtDeducted).plus(r.stWithheld) })),
      ...rec.filter((r) => r.reversedOn && r.reversedOn <= to).map((r) => ({ date: r.reversedOn!, ref: r.number, text: "Payment reversed", dr: D(r.amountReceived).plus(r.whtDeducted).plus(r.stWithheld), cr: D(0) })),
      ...refunds.map(({ u, number }) => ({ date: u.useDate, ref: number, text: "Refund paid to you", dr: D(u.amount), cr: D(0) })),
    ].sort((a, b) => a.date.localeCompare(b.date) || a.ref.localeCompare(b.ref));
    const opening = mv.filter((m) => m.date < from).reduce((s, m) => s.plus(m.dr).minus(m.cr), D(0));
    let bal = opening;
    const rows = [["", "", "Opening balance", "", "", money(opening)], ...mv.filter((m) => m.date >= from).map((m) => {
      bal = bal.plus(m.dr).minus(m.cr);
      return [m.date, m.ref, m.text, m.dr.isZero() ? "" : money(m.dr), m.cr.isZero() ? "" : money(m.cr), money(bal)];
    })];
    return {
      kind, title: "Statement of account", number: `SOA-${c.code}`, date: to, draft: false,
      parties: [issuer, { heading: "Customer", name: c.legalName, lines: partyLines(c) }],
      meta: [["Period", `${fmtD(from)} to ${fmtD(to)}`], ["Customer code", c.code], ["Payment terms", c.paymentTermsDays != null ? `${c.paymentTermsDays} days` : "—"], ["Credit limit", c.creditLimit ? money(c.creditLimit) : "—"]],
      table: { cols: [{ label: "Date" }, { label: "Reference" }, { label: "Details" }, { label: "Debit", num: true }, { label: "Credit", num: true }, { label: "Balance", num: true }], rows },
      totals: [["Balance due", money(bal), true]],
      notes: ["Please tell us within 15 days if anything on this statement does not agree with your records."],
      signatures: ["Accounts department"],
    };
  }

  if (kind === "journal") {
    const [j] = await db.select().from(journals).where(and(eq(journals.id, id), eq(journals.companyId, ctx.companyId)));
    if (!j) return null;
    const ls = await db.select({ l: journalLines, a: accounts }).from(journalLines).innerJoin(accounts, eq(accounts.id, journalLines.accountId)).where(eq(journalLines.journalId, id)).orderBy(asc(journalLines.lineNo));
    const dr = sum(ls.map((x) => x.l.debit)), cr = sum(ls.map((x) => x.l.credit));
    return {
      kind, title: "Journal voucher", number: j.number, date: j.journalDate, draft: !["posted", "reversed"].includes(j.status),
      parties: [{ ...issuer, heading: "Company" }],
      meta: [["Voucher no.", j.number], ["Date", j.journalDate], ["Source", j.source], ["Document", j.sourceDocNo ?? "—"], ["Status", j.status.replace(/_/g, " ")],
        ["Prepared by", (await userName(ctx, j.createdBy)) ?? "—"], ["Approved by", (await userName(ctx, j.approvedBy)) ?? "—"]],
      table: { cols: [{ label: "#" }, { label: "Account" }, { label: "Narration" }, { label: "Debit", num: true }, { label: "Credit", num: true }],
        rows: ls.map(({ l, a }) => [String(l.lineNo), `${a.code} ${a.name}`, l.description ?? "", D(l.debit).isZero() ? "" : money(l.debit), D(l.credit).isZero() ? "" : money(l.credit)]) },
      totals: [["Total debit", money(dr)], ["Total credit", money(cr)]],
      notes: [j.description], signatures: ["Prepared by", "Checked by", "Approved by"],
    };
  }
  return null;
}

/** Build one document ready to print, or null if it does not exist (or is not of that kind). */
export async function loadDocument(...args: Parameters<typeof build>): Promise<PrintDoc | null> {
  const doc = await build(...args);
  return doc && { ...doc, company: args[0].company.legalName };
}
