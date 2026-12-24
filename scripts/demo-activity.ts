/**
 * Posts six months of realistic demo activity (Jul–Dec 2026) through the real services, so the
 * dashboards, registers and reconciliations have something to show. Everything goes through the
 * same rules as the UI (tax engine, maker-checker, period checks). Safe to run once on a fresh
 * demo database: it stops if any invoice already exists.
 *
 *   npm run db:demo
 */
import { and, eq } from "drizzle-orm";
import { createDb } from "../src/db/client";
import * as s from "../src/db/schema";
import type { Ctx, Role } from "../src/domain/core/context";
import { createInvoice, postInvoice } from "../src/domain/ar/invoices";
import { submitEInvoice, SimulatedProvider } from "../src/domain/ar/einvoice";
import { createReceipt } from "../src/domain/ar/receipts";
import { createBill, postBill } from "../src/domain/ap/bills";
import { approvePayment, createPayment, postPayment } from "../src/domain/ap/payments";
import { approveJournal, createJournal, postJournal, submitJournal } from "../src/domain/gl/journals";
import { closePeriod } from "../src/domain/gl/periods";
import { addAsset, addFromPayables, pendingAdditions, runDepreciation } from "../src/domain/fa/assets";
import { autoReconcile, createEntryFromLine, createStatement } from "../src/domain/cm/cash";
import { depositWithholding, paySalesTax, postSettlement, settlementPosition } from "../src/domain/tax/settlement";
import { D, sum } from "../src/domain/money";

const db = await createDb({ migrate: true });
const [company] = await db.select().from(s.companies).limit(1);
if (!company) { console.log("No company. Run `npm run db:seed` first."); process.exit(1); }
if ((await db.select({ id: s.arInvoices.id }).from(s.arInvoices).limit(1)).length) {
  console.log("Demo activity already exists (invoices found). Use `npm run db:reset && npm run db:demo` to start over."); process.exit(0);
}
const users = await db.select().from(s.users).where(eq(s.users.companyId, company.id));
const as = (role: Role): Ctx => ({ db, companyId: company.id, userId: users.find((u) => u.role === role)!.id, role });
const acc = as("accountant"), appr = as("approver"), admin = as("admin"), tax = as("tax_filer");
const one = async <T>(q: Promise<T[]>) => (await q)[0];
const party = (code: string) => one(db.select().from(s.parties).where(and(eq(s.parties.companyId, company.id), eq(s.parties.code, code))));
const item = (code: string) => one(db.select().from(s.items).where(and(eq(s.items.companyId, company.id), eq(s.items.code, code))));
const account = (code: string) => one(db.select().from(s.accounts).where(and(eq(s.accounts.companyId, company.id), eq(s.accounts.code, code))));
const dept = (code: string) => one(db.select().from(s.departments).where(and(eq(s.departments.companyId, company.id), eq(s.departments.code, code))));
const period = (code: string) => one(db.select().from(s.periods).where(and(eq(s.periods.companyId, company.id), eq(s.periods.code, code))));
const banks = await db.select().from(s.bankAccounts).where(eq(s.bankAccounts.companyId, company.id));
const meezan = banks.find((b) => b.name.startsWith("Meezan"))!;

let failures = 0;
async function step<T>(label: string, fn: () => Promise<T>): Promise<T | undefined> {
  try { return await fn(); } catch (e) { failures++; console.warn(`  ! ${label}: ${(e as Error).message}`); return undefined; }
}
async function manualJournal(date: string, description: string, lines: Parameters<typeof createJournal>[1]["lines"], source: "manual" | "opening" = "manual") {
  const maker = source === "opening" ? admin : acc;
  const j = await createJournal(maker, { journalDate: date, description, lines, source });
  await submitJournal(maker, j!.id);
  await approveJournal(appr, j!.id);
  await postJournal(appr, j!.id);
}

const [C001, C002, C003, V001, V002, V003, V004, V005] = await Promise.all(["C001", "C002", "C003", "V001", "V002", "V003", "V004", "V005"].map(party));
const [PUMP, BATT, SRVIT, SRVLOG, LAPTOP] = await Promise.all(["PUMP-01", "BATT-01", "SRV-IT", "SRV-LOG", "LAPTOP"].map(item));
const D_ = Object.fromEntries(await Promise.all(["HR", "OPS", "FIN", "PROC", "IT"].map(async (c) => [c, (await dept(c)).id])));
const wht = Object.fromEntries((await db.select().from(s.whtCategories).where(eq(s.whtCategories.companyId, company.id))).map((w) => [w.code, w.id]));
const provider = new SimulatedProvider();

console.log("Opening balances 1 Jul 2026…");
await step("opening journal", () => manualJournal("2026-07-01", "Opening balances FY2027", [
  { accountCode: "1030", debit: 6000000 }, { accountCode: "1020", debit: 150000 }, { accountCode: "1010", debit: 50000 },
  { accountCode: "3000", credit: 5000000 }, { accountCode: "3040", credit: 1200000 },
], "opening"));
await step("photocopier", async () => addAsset(acc, { description: "Office photocopier (Canon)", categoryId: (await one(db.select().from(s.assetCategories).where(eq(s.assetCategories.code, "OFFICE")))).id,
  inServiceDate: "2026-07-10", cost: "420000", departmentId: D_.FIN, offsetAccountId: (await account("1570")).id, tagNo: "KHI-OE-001" }));
await step("delivery van", async () => addAsset(acc, { description: "Suzuki delivery van", categoryId: (await one(db.select().from(s.assetCategories).where(eq(s.assetCategories.code, "VEHICLE")))).id,
  inServiceDate: "2026-07-15", cost: "3800000", departmentId: D_.OPS, offsetAccountId: (await account("1570")).id, tagNo: "KHI-VH-001" }));

const months = [["2026-07", 14, 90], ["2026-08", 16, 104], ["2026-09", 13, 96], ["2026-10", 18, 112], ["2026-11", 17, 108], ["2026-12", 12, 80]] as const;
const salaries = { HR: 100000, OPS: 250000, FIN: 130000, PROC: 90000, IT: 150000 };
let prevInvoices: { id: number; customer: number; total: string; wht: number }[] = [];
let prevBills: { id: number; vendor: number; total: string }[] = [];

for (const [ym, pumps, hours] of months) {
  const d = (day: number) => `${ym}-${String(day).padStart(2, "0")}`;
  const isDec = ym === "2026-12";
  console.log(`${ym}…`);
  const invoices: typeof prevInvoices = [];
  const sale = async (customerId: number, date: string, lines: Parameters<typeof createInvoice>[1]["lines"], whtRate = 0, placeOfSupply?: "punjab") => {
    const id = await createInvoice(acc, { customerId, invoiceDate: date, lines, departmentId: D_.OPS, placeOfSupply: placeOfSupply ?? null });
    await postInvoice(acc, id!);
    await submitEInvoice(acc, id!, provider);
    const [inv] = await db.select().from(s.arInvoices).where(eq(s.arInvoices.id, id!));
    invoices.push({ id: id!, customer: customerId, total: inv.total, wht: Math.round(Number(inv.subtotal) * whtRate) });
  };
  await step("pump sale", () => sale(C001.id, d(5), [{ itemId: PUMP.id, description: "", quantity: pumps, unitPrice: 100000 }], 0.04));
  await step("IT services", () => sale(C003.id, d(12), [{ itemId: SRVIT.id, description: "IT consulting", quantity: hours, unitPrice: 10000 }], 0, "punjab"));
  await step("battery sale", () => sale(C002.id, d(18), [{ itemId: BATT.id, description: "", quantity: 6, unitPrice: 20000 }]));

  const bills: typeof prevBills = [];
  const buy = async (input: Parameters<typeof createBill>[1]) => {
    const id = await createBill(acc, input);
    await postBill(acc, id!);
    const [b] = await db.select().from(s.apBills).where(eq(s.apBills.id, id!));
    bills.push({ id: id!, vendor: input.vendorId, total: b.total });
  };
  await step("rent", async () => buy({ vendorId: V005.id, billDate: d(1), supplierInvoiceNo: `RENT-${ym}`, departmentId: D_.FIN, whtCategoryId: wht.WHT_RENT,
    lines: [{ description: `Office rent ${ym}`, kind: "service", taxCategory: "exempt", quantity: 1, unitPrice: 250000, accountId: (await account("6100")).id }] }));
  await step("stock purchase", async () => buy({ vendorId: V002.id, billDate: d(3), supplierInvoiceNo: `MIS-${ym}`, supplierFbrInvoiceNo: `FBR-MIS-${ym}`, departmentId: D_.PROC,
    lines: [{ itemId: PUMP.id, description: "Pumps for resale", quantity: pumps, unitPrice: 60000, accountId: (await account("5000")).id }] }));
  await step("freight", () => buy({ vendorId: V001.id, billDate: d(8), supplierInvoiceNo: `SLS-${ym}`, departmentId: D_.OPS,
    lines: [{ itemId: SRVLOG.id, description: `Freight ${ym}`, quantity: 1, unitPrice: 150000 }] }));
  await step("software", async () => buy({ vendorId: V003.id, billDate: d(9), supplierInvoiceNo: `CS-${ym}`, departmentId: D_.IT,
    lines: [{ description: "Cloud ERP and email subscriptions", kind: "service", quantity: 1, unitPrice: 120000, accountId: (await account("6260")).id }] }));
  if (ym === "2026-08") await step("laptops", () => buy({ vendorId: V004.id, billDate: d(14), supplierInvoiceNo: "QT-2026-31", departmentId: D_.IT,
    lines: [{ itemId: LAPTOP.id, description: "Laptops for finance team", quantity: 3, unitPrice: 160000 }] }));

  await step("payroll", () => manualJournal(d(isDec ? 20 : 28), `Salaries ${ym}`, [
    ...Object.entries(salaries).map(([k, v]) => ({ accountCode: "6000", debit: v, departmentId: D_[k], description: `${k} salaries` })),
    { accountCode: "1030", credit: Object.values(salaries).reduce((a, b) => a + b, 0) },
  ]));
  await step("utilities", () => manualJournal(d(isDec ? 15 : 22), `Electricity and internet ${ym}`, [
    { accountCode: "6110", debit: 85000, departmentId: D_.OPS }, { accountCode: "6200", debit: 40000, departmentId: D_.IT }, { accountCode: "1030", credit: 125000 },
  ]));

  // Customers pay last month's invoices; we pay last month's bills (maker-checker).
  for (const inv of prevInvoices) {
    await step("receipt", () => createReceipt(acc, { customerId: inv.customer, receiptDate: d(10), bankAccountId: meezan.id,
      amountReceived: D(inv.total).minus(inv.wht).toFixed(2), whtDeducted: inv.wht, certificateNo: inv.wht ? `WHT-${ym}-${inv.id}` : null, allocations: [{ invoiceId: inv.id, amount: inv.total }] }));
  }
  for (const b of prevBills) {
    await step("payment", async () => {
      const p = await createPayment(acc, { vendorId: b.vendor, paymentDate: d(isDec ? 16 : 20), bankAccountId: meezan.id, instrumentNo: `IBFT-${ym}-${b.id}`, allocations: [{ billId: b.id, amount: b.total }] });
      await approvePayment(appr, p!.id);
      await postPayment(appr, p!.id);
    });
  }
  prevInvoices = invoices; prevBills = bills;

  if (ym === "2026-08") for (const p of await pendingAdditions(acc)) {
    await step("asset from AP", async () => addFromPayables(acc, p.lineId, { description: p.description, categoryId: p.categories[0].id, inServiceDate: p.billDate, departmentId: D_.FIN }));
  }

  if (!isDec) {
    const per = await period(ym);
    await step("depreciation", () => runDepreciation(acc, per.id));
    // Monthly sales tax: settle, pay; deposit last month's withholding.
    for (const j of ["FBR", "SRB", "PRA"] as const) {
      await step(`${j} settlement`, async () => {
        const pos = await settlementPosition(tax, per.id, j);
        if (!pos.outputs.length && !pos.inputs.length) return;
        await postSettlement(tax, per.id, j);
        if (D(pos.net).gt(0)) await paySalesTax(tax, { jurisdiction: j, periodId: per.id, bankAccountId: meezan.id, date: d(28), amount: pos.net, cprNo: `CPR-${j}-${ym}` });
      });
    }
    await step("WHT deposit", async () => {
      const open = await db.select().from(s.withholdingEntries).where(and(eq(s.withholdingEntries.companyId, company.id), eq(s.withholdingEntries.direction, "deducted_by_us"), eq(s.withholdingEntries.periodId, per.id)));
      const ids = open.filter((e) => !e.challanNo).map((e) => e.id);
      if (ids.length) await depositWithholding(tax, { entryIds: ids, bankAccountId: meezan.id, date: d(28), cprNo: `CPR-WHT-${ym}` });
    });
    // Bank statement for Meezan: every ledger movement this month plus a bank charge, then reconcile.
    await step("bank statement", async () => {
      const rows = await db.select({ date: s.journals.journalDate, desc: s.journals.description, no: s.journals.sourceDocNo, dr: s.journalLines.debit, cr: s.journalLines.credit })
        .from(s.journalLines).innerJoin(s.journals, eq(s.journals.id, s.journalLines.journalId))
        .where(and(eq(s.journalLines.accountId, meezan.glAccountId), eq(s.journals.periodId, per.id)));
      const [prev] = (await db.select().from(s.bankStatements).where(eq(s.bankStatements.bankAccountId, meezan.id))).slice(-1);
      const opening = D(prev?.closingBalance ?? 0);
      const lines = [...rows.sort((a, b) => a.date.localeCompare(b.date)).map((r) => ({ txnDate: r.date, description: r.desc.slice(0, 80), reference: r.no, amount: D(r.dr).minus(r.cr).toFixed(2) })),
        { txnDate: per.endDate, description: "Bank charges and excise duty", reference: null, amount: "-1750.00" }];
      const closing = opening.plus(sum(lines.map((l) => l.amount)));
      const st = await createStatement(acc, { bankAccountId: meezan.id, statementNo: `MZN-${ym}`, statementDate: per.endDate, openingBalance: opening.toFixed(2), closingBalance: closing.toFixed(2), lines });
      await autoReconcile(acc, st!);
      const [charge] = await db.select().from(s.bankStatementLines).where(and(eq(s.bankStatementLines.statementId, st!), eq(s.bankStatementLines.status, "unreconciled")));
      if (charge) await createEntryFromLine(acc, charge.id, { accountId: (await account("6290")).id, departmentId: D_.FIN });
    });
  }
}

for (const ym of ["2026-07", "2026-08", "2026-09", "2026-10"]) await step(`close ${ym}`, async () => closePeriod(admin, (await period(ym)).id));
console.log(failures ? `Done with ${failures} step(s) skipped (see warnings above).` : "Done: Jul–Dec 2026 demo activity posted.");
process.exit(0);
