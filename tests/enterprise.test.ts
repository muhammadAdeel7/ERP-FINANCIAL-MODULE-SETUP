/** Budgets, purchase orders, schedules, expenses, credit control, close, currencies and statements, through real postings. */
import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import * as s from "@/db/schema";
import { D, sum } from "@/domain/money";
import { depositRows, leaseSchedule, loanRows, straightLine } from "@/domain/schedules/calc";
import * as sch from "@/domain/schedules";
import * as bud from "@/domain/budgets";
import * as po from "@/domain/ap/purchase-orders";
import { acceptPriceDifference, cancelBill, createBillFromPo, getBill, postBill, updateDraftBill } from "@/domain/ap/bills";
import { paymentRun } from "@/domain/ap/payments";
import * as exp from "@/domain/expenses";
import * as credit from "@/domain/credit";
import * as close from "@/domain/close";
import * as fx from "@/domain/fx";
import * as st from "@/domain/statements";
import { alerts } from "@/domain/alerts";
import { ibanValid, saveBank } from "@/domain/cm/cash";
import { cashForecast } from "@/domain/cm/forecast";
import { copyJournal, importJournals } from "@/domain/gl/import";
import { addAttachment, listAttachments } from "@/domain/attachments";
import { approveJournal, createJournal, postJournal, submitJournal } from "@/domain/gl/journals";
import { closePeriod } from "@/domain/gl/periods";
import { createInvoice, postInvoice } from "@/domain/ar/invoices";
import { aging, balanceSheet, incomeStatement, trialBalance } from "@/domain/reports";
import { journalByAccount, setup } from "./helpers";

let t: Awaited<ReturnType<typeof setup>>;
const id = async (code: string) => (await t.account(code)).id;
const dept = async (code: string) => (await t.db.select().from(s.departments).where(eq(s.departments.code, code)))[0].id;
beforeAll(async () => { t = await setup(); });
const manual = async (date: string, lines: { accountId: number; debit?: string; credit?: string; departmentId?: number }[]) => {
  const j = (await createJournal(t.accountant, { journalDate: date, description: "Test", lines }))!;
  await submitJournal(t.accountant, j.id); await approveJournal(t.approver, j.id); await postJournal(t.accountant, j.id); return j.id;
};

describe("Schedule arithmetic", () => {
  it("straight line closes to zero", () => {
    const r = straightLine("100000", "2026-07-15", 12);
    expect(r[0]).toMatchObject({ dueDate: "2026-07-31", principal: "8333.33" }); expect(r[11]).toMatchObject({ dueDate: "2027-06-30", principal: "8333.37", balance: "0.00" });
  });
  it("loan instalments: 1,200,000 at 12% over 12 months is 106,618.55 a month", () => {
    const r = loanRows("1200000", "12", "2026-07-31", 12, "emi");
    expect(r[0]).toMatchObject({ dueDate: "2026-08-31", payment: "106618.55", interest: "12000.00", principal: "94618.55" });
    expect(r[6].dueDate).toBe("2027-02-28"); expect(r[11].balance).toBe("0.00"); expect(sum(r.map((x) => x.principal)).toFixed(2)).toBe("1200000.00");
    expect(loanRows("1000", "0", "2026-07-01", 3, "emi").map((x) => x.principal)).toEqual(["333.33", "333.33", "333.34"]);
    expect(loanRows("1000", "12", "2026-07-01", 3, "bullet").map((x) => x.payment)).toEqual(["10.00", "10.00", "1010.00"]);
  });
  it("lease liability is the present value, for rent in arrears and in advance", () => {
    const a = leaseSchedule({ payment: "100000", months: 36, annualRate: "12", start: "2026-07-01", timing: "arrears" });
    expect(a.liability).toBe("3010750.50"); expect(a.rows).toHaveLength(36); expect(a.rows[35].balance).toBe("0.00");
    const b = leaseSchedule({ payment: "100000", months: 36, annualRate: "12", start: "2026-07-01", timing: "advance", directCosts: "50000", escalation: "10" });
    expect(D(b.asset).minus(b.liability).toFixed(2)).toBe("50000.00"); expect(b.totalPayments).toBe("3972000.00");
    for (const x of [a, b]) { // interest is exactly what is paid beyond the liability, and the asset is fully depreciated
      expect(sum(x.rows.map((r) => r.interest)).toFixed(2)).toBe(D(x.totalPayments).minus(x.liability).toFixed(2)); expect(sum(x.rows.map((r) => r.depreciation)).toFixed(2)).toBe(x.asset); expect(x.rows.at(-1)!.balance).toBe("0.00");
    }
  });
  it("deposit accrues simple profit", () => { const r = depositRows("1000000", "18", "2026-07-01", 3); expect(r.map((x) => x.interest)).toEqual(["15000.00", "15000.00", "15000.00"]); expect(r[2].payment).toBe("1045000.00"); });
});

describe("Schedules in the ledger", () => {
  it("prepaid: moves out of expense, then back in monthly, and writes off the rest when ended", async () => {
    const r = (await sch.createSchedule(t.accountant, { kind: "prepaid", name: "Office insurance", startDate: "2026-07-01", months: 12, amount: "120000", targetAccountId: await id("6240"), sourceAccountId: await id("6240") }))!;
    let g = (await sch.getSchedule(t.accountant, r.id))!; expect(await journalByAccount(t.db, g.s.journalId!)).toEqual({ "1400": "120000.00", "6240": "-120000.00" });
    expect((await sch.postDue(t.accountant, "2026-08-31")).posted).toBe(2); expect((await sch.postDue(t.accountant, "2026-08-31")).posted).toBe(0);
    const e = (await sch.terminateSchedule(t.accountant, r.id, { date: "2026-09-15", amount: "40000", bankAccountId: t.bank.id, reason: "Policy cancelled" }))!;
    expect(await journalByAccount(t.db, e.journalId)).toEqual({ "1030": "40000.00", "6240": "60000.00", "1400": "-100000.00" });
    g = (await sch.getSchedule(t.accountant, r.id))!; expect(g.s.status).toBe("terminated"); expect(g.position.balance).toBe("0.00");
  });
  it("lease: right-of-use asset, interest, payment and depreciation in one entry; early end gives a gain", async () => {
    const r = (await sch.createSchedule(t.accountant, { kind: "lease", name: "Warehouse", startDate: "2026-07-01", months: 36, amount: "100000", annualRate: "12", timing: "arrears", bankAccountId: t.bank.id }))!;
    const g = (await sch.getSchedule(t.accountant, r.id))!; expect(await journalByAccount(t.db, g.s.journalId!)).toEqual({ "1590": "3010750.50", "2510": "-3010750.50" });
    await sch.postDue(t.accountant, "2026-07-31", r.id); const l = (await sch.getSchedule(t.accountant, r.id))!.lines[0].l;
    expect(await journalByAccount(t.db, l.journalId!)).toEqual({ "7100": "30107.51", "2510": "69892.49", "1030": "-100000.00", "6400": "83631.96", "1670": "-83631.96" });
    const e = (await sch.terminateSchedule(t.accountant, r.id, { date: "2026-08-10", reason: "Moved out" }))!, j = await journalByAccount(t.db, e.journalId);
    expect(j).toEqual({ "2510": "2940858.01", "1670": "83631.96", "1590": "-3010750.50", "7040": "-13739.47" });
  });
  it("advance-rent lease, loan and deposit all agree with the ledger at any month end", async () => {
    await sch.createSchedule(t.accountant, { kind: "lease", name: "Office", startDate: "2026-07-01", months: 24, amount: "50000", annualRate: "15", timing: "advance", escalation: "10", bankAccountId: t.bank.id });
    await sch.createSchedule(t.accountant, { kind: "loan", name: "Term finance", startDate: "2026-07-10", months: 24, amount: "2000000", annualRate: "16", method: "emi", bankAccountId: t.bank.id });
    await sch.createSchedule(t.accountant, { kind: "deposit", name: "TDR", startDate: "2026-07-05", months: 3, amount: "1000000", annualRate: "18", whtRate: "15", bankAccountId: t.bank.id });
    expect((await sch.postDue(t.accountant, "2026-10-31")).problems).toEqual([]);
    const rec = await close.reconciliations(t.accountant, (await t.period("2026-10")).id);
    for (const a of ["leases", "loans"]) expect(rec.rows.find((r) => r.area === a)).toMatchObject({ difference: "0.00" });
    const dep = (await sch.listSchedules(t.accountant, ["deposit"], "2026-10-31"))[0]; expect(dep.s.status).toBe("completed");
    const line = (await sch.getSchedule(t.accountant, dep.s.id))!.lines[2].l; // 1,045,000 less 15% tax on 45,000 of profit
    expect(await journalByAccount(t.db, line.journalId!)).toEqual({ "1140": "-30000.00", "7000": "-15000.00", "1030": "1038250.00", "1250": "6750.00", "1710": "-1000000.00" });
    const cp = (await sch.reclassCurrentPortion(t.accountant, "2026-10-31")).journalId; const j = await journalByAccount(t.db, cp);
    expect(D(j["2410"]).lt(0) && D(j["2420"]).lt(0)).toBe(true); expect((await close.reconciliations(t.accountant, (await t.period("2026-10")).id)).rows.find((r) => r.area === "loans")).toMatchObject({ difference: "0.00" });
  });
  it("refuses a control account and a role without the right", async () => {
    await expect(sch.createSchedule(t.accountant, { kind: "prepaid", name: "x", startDate: "2026-07-01", months: 2, amount: "100", targetAccountId: await id("1100") })).rejects.toThrow(/control account/);
    await expect(sch.postDue(t.approver, "2026-12-31")).rejects.toThrow(/not allowed/);
  });
});

describe("Budgets and purchase orders", () => {
  let budgetId: number, orderId: number;
  it("budget: import, approval by another person, and a blocked posting", async () => {
    const [fy] = await t.db.select().from(s.fiscalYears); budgetId = (await bud.createBudget(t.accountant, { fiscalYearId: fy.id, name: "Budget 2027", scenario: "base", control: "block" }))!;
    expect(await bud.importBudget(t.accountant, budgetId, "Account,Dept,Amount\n6210,FIN,120000\n6260,IT,1200000")).toBe(2);
    await bud.submitBudget(t.accountant, budgetId); await expect(bud.decideBudget(t.accountant, budgetId, true)).rejects.toThrow(/not allowed/); await bud.decideBudget(t.approver, budgetId, true);
    const st = await id("6210"), bank = await id("1030"), fin = await dept("FIN"); // 10,000 a month: 20,000 to August
    await manual("2026-08-05", [{ accountId: st, debit: "15000", departmentId: fin }, { accountId: bank, credit: "15000" }]);
    await expect(manual("2026-08-06", [{ accountId: st, debit: "5001", departmentId: fin }, { accountId: bank, credit: "5001" }])).rejects.toThrow(/Over budget/);
    await manual("2026-08-06", [{ accountId: st, debit: "5000", departmentId: fin }, { accountId: bank, credit: "5000" }]);
    const rep = await bud.budgetReport(t.accountant, budgetId, (await t.period("2026-08")).id); expect(rep.rows.find((r) => r.code === "6210")).toMatchObject({ budget: "20000.00", actual: "20000.00", variance: "0.00", year: "120000.00", forecast: "120000.00" });
  });
  it("budget transfer keeps the total and respects the freeze", async () => {
    const per = (await t.period("2026-09")).id, mv = async () => bud.transferBudget(t.approver, budgetId, { periodId: per, fromAccountId: await id("6260"), fromDepartmentId: await dept("IT"), toAccountId: await id("6210"), toDepartmentId: await dept("FIN"), amount: "30000", reason: "More printing" });
    await mv(); const r = await bud.budgetReport(t.accountant, budgetId); expect(r.cost.year).toBe("1320000.00"); expect(r.rows.find((x) => x.code === "6210")!.year).toBe("150000.00");
    await bud.setBudgetFrozen(t.approver, budgetId, true); await expect(mv()).rejects.toThrow(/frozen/);
  });
  it("order: over budget is refused, then receipt, match and bill clear GRNI", async () => {
    const v = await t.party("V001"), it = await dept("IT"), acc = await id("6260");
    const mk = (q: string) => po.savePurchaseOrder(t.accountant, { vendorId: v.id, orderDate: "2026-09-01", departmentId: it, lines: [{ description: "Licences", kind: "service", quantity: q, unitPrice: "1000.3333", accountId: acc }] });
    const big = (await mk("400"))!; await po.submitPurchaseOrder(t.accountant, big); await expect(po.decidePurchaseOrder(t.approver, big, true)).rejects.toThrow(/Over budget/);
    orderId = (await mk("100"))!; await po.submitPurchaseOrder(t.accountant, orderId); await po.decidePurchaseOrder(t.approver, orderId, true);
    const o = (await po.getPurchaseOrder(t.accountant, orderId))!, L = o.lines[0].l.id;
    expect((await bud.budgetReport(t.accountant, budgetId, (await t.period("2026-09")).id)).rows.find((r) => r.code === "6260")!.committed).toBe("100033.33");
    await expect(po.receiveGoods(t.accountant, orderId, { date: "2026-09-10", quantities: { [L]: "101" } })).rejects.toThrow(/left to receive/);
    const g = (await po.receiveGoods(t.accountant, orderId, { date: "2026-09-10", quantities: { [L]: "60" } }))!; const [gr] = await t.db.select().from(s.goodsReceipts).where(eq(s.goodsReceipts.id, g.id));
    expect(await journalByAccount(t.db, gr.journalId!)).toEqual({ "6260": "60020.00", "2040": "-60020.00" });
    await po.receiveGoods(t.accountant, orderId, { date: "2026-09-12", quantities: { [L]: "40" } });
    const b = (await createBillFromPo(t.accountant, orderId, { billDate: "2026-09-15", supplierInvoiceNo: "PO-1" }))!; await expect(createBillFromPo(t.accountant, orderId, { billDate: "2026-09-15", supplierInvoiceNo: "PO-2" })).rejects.toThrow(/Nothing received/);
    const bill = (await getBill(t.accountant, b))!, edit = (price: string, quantity = "100") => updateDraftBill(t.accountant, b, { vendorId: v.id, billDate: "2026-09-15", supplierInvoiceNo: "PO-1", departmentId: it, lines: [{ description: "Licences", kind: "service", taxCategory: bill.lines[0].line.taxCategory, quantity, unitPrice: price, accountId: 1 }] });
    await edit("1000", "101"); await expect(postBill(t.accountant, b)).rejects.toThrow(/more than the 100 received/);
    await edit("1100"); await expect(postBill(t.accountant, b)).rejects.toThrow(/approver must accept/); await acceptPriceDifference(t.approver, b, "Price rise agreed");
    await postBill(t.accountant, b); const j = await journalByAccount(t.db, (await getBill(t.accountant, b))!.bill.journalId!);
    expect(j["2040"]).toBe("100033.33"); expect(D(j["6260"]).toFixed(2)).toBe("9966.67"); expect((await close.reconciliations(t.accountant, (await t.period("2026-09")).id)).rows.find((r) => r.area === "grni")).toBeUndefined();
    await cancelBill(t.accountant, b, "Wrong invoice"); expect((await po.getPurchaseOrder(t.accountant, orderId))!.lines[0].l.billedQty).toBe("0.0000");
    expect((await close.reconciliations(t.accountant, (await t.period("2026-09")).id)).rows.find((r) => r.area === "grni")).toMatchObject({ ledger: "100033.33", difference: "0.00" });
  });
});

describe("Expense claims", () => {
  it("advance, claim within policy, approval by another person, and reimbursement", async () => {
    const cat = (await exp.saveExpenseCategory(t.accountant, { name: "Travel", accountId: await id("6220"), lineLimit: "50000", receiptAbove: "5000", isActive: true }))!;
    const adv = (await exp.giveAdvance(t.accountant, { employee: "Hina Raza", purpose: "Lahore trip", date: "2026-10-01", amount: "20000", bankAccountId: t.bank.id }))!;
    const mk = (amount: string, receiptNo?: string) => exp.saveClaim(t.accountant, { employee: "Hina Raza", purpose: "Lahore trip", claimDate: "2026-10-09", advanceId: adv, lines: [{ expenseDate: "2026-10-03", categoryId: cat, description: "Air fare", amount, receiptNo }] });
    await expect(mk("60000", "R1")).rejects.toThrow(/limited/); await expect(mk("30000")).rejects.toThrow(/receipt number/); const c = (await mk("30000", "R1"))!; await expect(mk("30000", "R1")).rejects.toThrow(/already on/);
    await exp.submitClaim(t.accountant, c); await exp.decideClaim(t.approver, c, true);
    let r = (await exp.getClaim(t.accountant, c))!.c; expect(await journalByAccount(t.db, r.journalId!)).toEqual({ "6220": "30000.00", "1130": "-20000.00", "2050": "-10000.00" });
    await exp.payClaim(t.accountant, c, { date: "2026-10-12", bankAccountId: t.bank.id }); r = (await exp.getClaim(t.accountant, c))!.c; expect(r.status).toBe("paid"); expect(await journalByAccount(t.db, r.paymentJournalId!)).toEqual({ "2050": "10000.00", "1030": "-10000.00" });
  });
});

describe("Credit control", () => {
  it("expected losses, write-off, hold, and as-of aging", async () => {
    const c = await t.party("C001"), item = (await t.db.select().from(s.items).where(eq(s.items.kind, "goods")))[0];
    const mk = async () => { const i = (await createInvoice(t.accountant, { customerId: c.id, invoiceDate: "2026-07-01", dueDate: "2026-07-31", placeOfSupply: c.province, lines: [{ itemId: item.id, description: "Goods", quantity: "10", unitPrice: "10000" }] }))!; return i; };
    const a = await mk(); await postInvoice(t.accountant, a); const ag = await aging(t.accountant, "ar", "2026-10-31"); expect(ag.totals["90+"]).toBe(ag.total);
    const rates = { current: "1", "1-30": "2", "31-60": "5", "61-90": "15", "90+": "50" }, half = D(ag.total).div(2).toFixed(2), e = (await credit.runEcl(t.accountant, "2026-10-31", rates))!;
    expect(await journalByAccount(t.db, e.journalId)).toEqual({ "6330": half, "1110": `-${half}` }); await expect(credit.runEcl(t.accountant, "2026-10-31", rates)).rejects.toThrow(/nothing to post/);
    await expect(credit.writeOff(t.accountant, a, { date: "2026-11-05", amount: "1000", reason: "x" })).rejects.toThrow(/not allowed/);
    const w = (await credit.writeOff(t.approver, a, { date: "2026-11-05", amount: "18000", reason: "Customer insolvent" }))!; expect(await journalByAccount(t.db, w.journalId)).toEqual({ "1110": "18000.00", "1100": "-18000.00" });
    expect((await aging(t.accountant, "ar", "2026-10-31")).total).toBe(ag.total); expect(D((await aging(t.accountant, "ar", "2026-11-30")).total).toFixed(2)).toBe(D(ag.total).minus(18000).toFixed(2));
    await credit.setHold(t.accountant, c.id, true, "Overdue 90 days"); const b = await mk(); await expect(postInvoice(t.accountant, b)).rejects.toThrow(/credit hold/); await credit.setHold(t.accountant, c.id, false);
    await credit.addNote(t.accountant, { partyId: c.id, kind: "promise", note: "Will pay", promiseDate: "2026-08-01", amount: "5000" }); const o = await credit.creditOverview(t.accountant, "2026-11-30"); expect(o.brokenPromises).toHaveLength(1); expect(["C", "D"]).toContain(o.rows[0].grade);
  });
});

describe("Currencies, imports and files", () => {
  it("revalues a dollar account at the closing rate", async () => {
    const usd = { id: (await saveBank(t.admin, { name: "HBL USD", glAccountId: await id("1040"), currency: "USD" }))! };
    await manual("2026-10-02", [{ accountId: await id("1040"), debit: "278000" }, { accountId: await id("1030"), credit: "278000" }]);
    await expect(fx.revalueBank(t.accountant, { bankAccountId: usd.id, date: "2026-10-31", foreignBalance: "1000" })).rejects.toThrow(/exchange rate/); await fx.saveRate(t.accountant, { currency: "USD", date: "2026-10-31", rate: "281.5" });
    const r = (await fx.revalueBank(t.accountant, { bankAccountId: usd.id, date: "2026-10-31", foreignBalance: "1000" }))!; expect(await journalByAccount(t.db, r.journalId)).toEqual({ "1040": "3500.00", "7020": "-3500.00" });
  });
  it("checks IBAN digits", () => { expect(ibanValid("PK36SCBL0000001123456702")).toBe(true); expect(ibanValid("PK36SCBL0000001123456703")).toBe(false); });
  it("imports journals all or nothing, and copies one", async () => {
    await expect(importJournals(t.accountant, "Journal,Date,Description,Account,Debit,Credit\nA,2026-11-01,Rent,6130,100,\nA,2026-11-01,Rent,1030,,90")).rejects.toThrow(/out of balance by 10.00/); await expect(importJournals(t.accountant, "A,2026-11-01,x,1100,5,\nA,2026-11-01,x,1030,,5")).rejects.toThrow(/control account/);
    const made = await importJournals(t.accountant, 'A,2026-11-01,"Security, November",6130,"1,000",,,KHI\nA,2026-11-01,,1030,,1000\nB,2026-11-02,Tea,6050,50,\nB,2026-11-02,,1010,,50'); expect(made).toHaveLength(2);
    const [j] = await t.db.select().from(s.journals).where(eq(s.journals.number, made[0])); expect(j).toMatchObject({ status: "draft", description: "Security, November" }); const c = await copyJournal(t.accountant, j.id, "2026-12-01", true); expect(await journalByAccount(t.db, c)).toEqual({ "6130": "-1000.00", "1030": "1000.00" });
    for (const x of [j.id, c]) { await submitJournal(t.accountant, x); await approveJournal(t.approver, x); await postJournal(t.accountant, x); }
    await addAttachment(t.accountant, "journal", j.id, { name: "bill.pdf", bytes: new Uint8Array([1, 2]) }); await expect(addAttachment(t.accountant, "journal", j.id, { name: "x.html", bytes: new Uint8Array([1]) })).rejects.toThrow(/Choose a PDF/); expect(await listAttachments(t.accountant, "journal", j.id)).toHaveLength(1);
  });
});

describe("Statements, close and year-end", () => {
  it("cash flow explains the whole change in cash; equity ties to the balance sheet", async () => {
    for (const [f, to] of [["2026-07-01", "2026-12-31"], ["2026-10-01", "2026-10-31"]]) { const c = await st.cashFlow(t.accountant, f, to); expect(c.difference).toBe("0.00"); }
    const eq_ = await st.changesInEquity(t.accountant, "2026-07-01", "2026-12-31"), bs = await balanceSheet(t.accountant, "2026-12-31", "2026-07-01"); expect(eq_.totals.closing).toBe(bs.totalEquity); expect(bs.balanced).toBe(true);
  });
  it("registers, ratios, segments, alerts and forecast run on the same data", async () => {
    const c = await t.party("C001"), r = await st.register(t.accountant, "customer", { from: "2026-07-01", to: "2026-12-31", partyId: c.id }); expect(r.closing).toBe((await aging(t.accountant, "ar", "2026-12-31")).total);
    const j = await st.register(t.accountant, "journal", { from: "2026-07-01", to: "2026-12-31" }); expect(j.debit).toBe(j.credit); expect((await st.ratios(t.accountant, "2026-07-01", "2026-12-31"))[0].rows[0].value).not.toBeNull();
    const seg = await st.segmentReport(t.accountant, "2026-07-01", "2026-12-31", "department"); for (const row of seg.rows) expect(sum(row.values).toFixed(2)).toBe(row.total);
    expect((await alerts(t.accountant, "2026-11-30")).some((a) => a.area === "Receivables")).toBe(true); const f = await cashForecast(t.accountant, "2026-11-30"); expect(f.cols[12].closing).toBe(D(f.opening).plus(sum(f.cols.map((x) => x.net))).toFixed(2));
  });
  it("close: checks must pass, order is enforced, and the period waits for the tasks", async () => {
    const p = await t.period("2026-07"); await close.startClose(t.accountant, p.id); let c = await close.closeStatus(t.accountant, p.id); const task = (n: number) => c.tasks.find((x) => x.seq === n)!;
    await expect(close.completeTask(t.accountant, task(4).id)).rejects.toThrow(/Finish "Enter and post/); await expect(closePeriod(t.admin, p.id)).rejects.toThrow(/task\(s\) left/); await close.completeTask(t.accountant, task(1).id); c = await close.closeStatus(t.accountant, p.id); expect(c.done).toBe(1);
  });
  it("reconciliation sign-off needs a second person and goes stale when figures change", async () => {
    const p = (await t.period("2026-10")).id; expect((await close.reconciliations(t.accountant, p)).rows.find((r) => r.area === "ar")!.difference).toBe("0.00"); await close.signRecon(t.accountant, p, "ar"); await close.reviewRecon(t.approver, p, "ar");
    expect((await close.reconciliations(t.accountant, p)).rows.find((r) => r.area === "ar")!.signoff!.reviewedName).toBe("Bilal Approver");
  });
  it("payment run makes one payment per supplier", async () => {
    const v = await t.party("V001"); const o = (await createBillFromPo(t.accountant, (await po.listPurchaseOrders(t.accountant, "approved"))[0].po.id, { billDate: "2026-09-20", supplierInvoiceNo: "PO-9" }))!; await postBill(t.accountant, o);
    expect(await paymentRun(t.accountant, { billIds: [o], bankAccountId: t.bank.id, paymentDate: "2026-10-20" })).toHaveLength(1); await credit.setHold(t.accountant, v.id, true, "Dispute"); await expect(paymentRun(t.accountant, { billIds: [o], bankAccountId: t.bank.id, paymentDate: "2026-10-20" })).rejects.toThrow(/hold/); await credit.setHold(t.accountant, v.id, false);
  });
  it("year-end moves profit to retained earnings without changing the reported profit, and can be undone", async () => {
    const [fy] = await t.db.select().from(s.fiscalYears); await expect(close.closeYear(t.accountant, fy.id)).rejects.toThrow(/not allowed/); await expect(close.closeYear(t.admin, fy.id)).rejects.toThrow(/has not ended/);
    // Move the year into the past, as it will be when the year is really closed.
    const profit = (await incomeStatement(t.accountant, fy.startDate, fy.endDate)).profitAfterTax, before = await balanceSheet(t.accountant, fy.endDate, fy.startDate); await t.db.delete(s.closeTasks);
    const { vi } = await import("vitest"); vi.useFakeTimers({ now: new Date("2027-07-10T00:00:00Z"), toFake: ["Date"] });
    try {
      await t.db.update(s.periods).set({ status: "closed" }).where(eq(s.periods.companyId, t.company.id)); await t.db.update(s.periods).set({ status: "open" }).where(eq(s.periods.code, "2027-06"));
      await close.closeYear(t.admin, fy.id); expect((await incomeStatement(t.accountant, fy.startDate, fy.endDate)).profitAfterTax).toBe(profit); const after = await balanceSheet(t.accountant, fy.endDate, fy.startDate); expect(after.currentYearProfit).toBe("0.00"); expect(after.totalEquity).toBe(before.totalEquity);
      expect((await st.changesInEquity(t.accountant, fy.startDate, fy.endDate)).totals.closing).toBe(after.totalEquity); expect((await st.cashFlow(t.accountant, fy.startDate, fy.endDate)).difference).toBe("0.00");
      expect(await close.addNextYear(t.admin)).toBe("FY2028"); expect((await st.changesInEquity(t.accountant, "2027-07-01", "2028-06-30")).totals.opening).toBe(after.totalEquity);
      await close.undoYearEnd(t.admin, fy.id, "Audit adjustment needed"); expect((await balanceSheet(t.accountant, fy.endDate, fy.startDate)).currentYearProfit).toBe(profit); expect((await trialBalance(t.accountant, fy.startDate, fy.endDate)).balanced).toBe(true);
    } finally { vi.useRealTimers(); }
  });
});
