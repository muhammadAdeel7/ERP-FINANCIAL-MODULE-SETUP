/** Uploading documents and lists that go through their own services: journals, invoices, payments, employees, registers… */
import { beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import * as s from "@/db/schema";
import { checkUpload, importUpload, listUploads, undoUpload } from "@/domain/upload";
import { kindDef, kindsFor } from "@/domain/upload/catalog";
import { dateOrder, readDate } from "@/domain/upload/cells";
import { matchColumns } from "@/domain/upload/kinds";
import { postBill } from "@/domain/ap/bills";
import { postInvoice } from "@/domain/ar/invoices";
import { createJournal, submitJournal } from "@/domain/gl/journals";
import { postUpload, uploadRecords } from "@/domain/upload/records";
import { readTable } from "@/lib/read-table";
import type { Ctx } from "@/domain/core/context";
import { setup } from "./helpers";

let t: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => { t = await setup(); });
const map = (k: string, text: string) => { const def = kindDef(k); return def ? matchColumns(def, readTable(text).head) : {}; };
const check = (k: string, text: string, c: Ctx = t.admin) => checkUpload(c, k, text, map(k, text));
const load = (k: string, text: string, c: Ctx = t.admin) => importUpload(c, k, text, map(k, text), "test.csv");
const ids = async (upload: number) => (await t.db.select().from(s.uploads).where(eq(s.uploads.id, upload)))[0].recordIds;
const ok = async (k: string, text: string, n: number, c: Ctx = t.admin) => { const r = await check(k, text, c); expect(r.mistakes, k).toEqual([]); expect(r.ready, k).toBe(n); const u = await load(k, text, c); expect(u.added, k).toBe(n); return u; };
const count = async () => ({ j: (await t.db.select().from(s.journals)).length, a: (await t.db.select().from(s.auditLog)).length, q: (await t.db.select().from(s.sequences)).map((x) => x.nextValue).join() });

it("reads dates the way Excel writes them", () => {
  for (const v of ["2026-12-05", "05/12/2026", "5-12-26", "5-Dec-26", "05 December 2026", "2026/12/5", "05/12/2026 00:00"]) expect(readDate(v, false), v).toBe("2026-12-05");
  expect(readDate("12/05/2026", true)).toBe("2026-12-05"); expect(readDate("31/02/2026", false)).toBeNull(); expect(readDate("soon", false)).toBeNull();
  expect(dateOrder(["12/31/2026", "12/05/2026"])).toEqual({ monthFirst: true, unsure: false }); expect(dateOrder(["31/12/2026"]).monthFirst).toBe(false); expect(dateOrder(["05/12/2026"]).unsure).toBe(true);
});

describe("journals", () => {
  const good = "Voucher No,Voucher Date,Narration,Account Code,Dr,Cr,Dept\n1,15/12/2026,Electricity,6110,\"50,000\",,\n1,15/12/2026,,2020,,50000,\n2,20/12/2026,Rent,6100,1000,,\n2,,,1020,,1000,";
  it("makes and posts one journal from the rows that share a number, and a check saves nothing", async () => {
    const before = await count(), r = await check("journals", good, t.accountant); expect(r).toMatchObject({ ready: 2, wrong: 0 }); expect(await count()).toEqual(before);
    const { id } = await load("journals", good, t.accountant), made = await ids(id); expect(made).toHaveLength(2);
    const [j] = await t.db.select().from(s.journals).where(eq(s.journals.id, made[0])); expect(j).toMatchObject({ journalDate: "2026-12-15", description: "Electricity", status: "posted", source: "manual", createdBy: t.accountant.userId, postedBy: t.accountant.userId, approvedBy: null });
    expect((await uploadRecords(t.accountant, id)).states).toEqual([["posted", 2]]); expect((await uploadRecords(t.accountant, id)).rows[0]).toMatchObject({ name: "Electricity", amount: "50000.00", status: "posted" });
    expect((await t.db.select().from(s.journalLines).where(eq(s.journalLines.journalId, j.id))).map((l) => [l.debit, l.credit])).toEqual([["50000.00", "0.00"], ["0.00", "50000.00"]]);
    await expect(load("journals", good, t.accountant)).rejects.toThrow(/already uploaded from test.csv/); await expect(check("journals", good)).rejects.toThrow(/entered twice/);
    expect(await undoUpload(t.accountant, id)).toBe(2); const [back] = await t.db.select().from(s.journals).where(eq(s.journals.id, j.id)); expect(back.status).toBe("reversed"); const [rev] = await t.db.select().from(s.journals).where(eq(s.journals.id, back.reversedById!)); expect(rev).toMatchObject({ status: "posted", journalDate: "2026-12-15" });
    await load("journals", good, t.accountant);
  });
  it("posts an earlier upload whose journals still wait, and leaves journals typed by hand to approval", async () => {
    const [a, b] = (await t.db.select().from(s.accounts).where(eq(s.accounts.companyId, t.accountant.companyId))).filter((x) => ["6100", "1020"].includes(x.code)), line = (d: string) => ({ journalDate: d, description: "Old upload", lines: [{ accountId: a.id, debit: "5" }, { accountId: b.id, credit: "5" }] });
    const one = await createJournal(t.accountant, line("2026-12-10")), two = await createJournal(t.accountant, line("2026-12-11")), typed = await createJournal(t.accountant, line("2026-12-12")); await submitJournal(t.accountant, two.id); await submitJournal(t.accountant, typed.id);
    const [u] = await t.db.insert(s.uploads).values({ companyId: t.accountant.companyId, kind: "journals", fileName: "old.xlsx", added: 2, recordIds: [one.id, two.id], createdBy: t.accountant.userId }).returning(); expect((await listUploads(t.accountant)).find((x) => x.id === u.id)!.waiting).toBe(2);
    await expect(postUpload(t.approver, u.id)).rejects.toThrow(/not in your|not allowed/); expect(await postUpload(t.accountant, u.id)).toBe(2); await expect(postUpload(t.accountant, u.id)).rejects.toThrow(/already posted/); expect((await uploadRecords(t.accountant, u.id)).waiting).toBe(0);
    expect((await t.db.select().from(s.journals).where(eq(s.journals.id, typed.id)))[0].status).toBe("pending_approval");
  });
  it("points at the row of every mistake, with the ledger's own rules", async () => {
    const r = await check("journals", "Journal,Date,Description,Account,Debit,Credit,Department\nA,2026-12-15,x one,6110,10,,\nA,2026-12-15,,2020,,9,\nB,2026-12-15,x two,1100,10,,\nB,2026-12-16,,6100,,10,\nC,2026-13-15,x three,6100,ten,,NOPE\nC,,,9999,,10,\nD,2019-01-01,x four,6100,5,,\nD,,,1020,,5,\n,2026-12-15,x five,6100,5,,");
    const at = (n: number) => r.mistakes.filter((m) => m.row === n).map((m) => m.text).join(" | ");
    expect(at(2)).toMatch(/out of balance by Rs 1.00/); expect(at(4)).toMatch(/control account/); expect(at(5)).toMatch(/not the same as on row 4/); expect(at(6)).toMatch(/not a date/); expect(at(6)).toMatch(/ten/); expect(at(6)).toMatch(/NOPE/); expect(at(7)).toMatch(/9999/); expect(at(8)).toMatch(/2019-01-01/); expect(at(10)).toMatch(/Journal is blank/); expect(r.ready).toBe(0);
  });
});

describe("sales and purchases", () => {
  it("invoices: priced and taxed as usual, then receipts against them", async () => {
    const text = "Invoice No,Customer,Date,Item,Details,Quantity,Price,Goods or service\nOLD-1,C001,2026-12-10,PUMP-01,,2,100000,\nOLD-1,,,,Fitting,1,5000,Service\nOLD-2,Lahore Retail Mart,2026-12-11,PUMP-01,,1,100000,";
    const u = await ok("invoices", text, 2, t.accountant), [one] = await ids(u.id), [inv] = await t.db.select().from(s.arInvoices).where(eq(s.arInvoices.id, one)); expect(inv).toMatchObject({ reference: "OLD-1", status: "draft", subtotal: "205000.00" }); expect(Number(inv.taxTotal)).toBeGreaterThan(0);
    expect(await check("invoices", text)).toMatchObject({ ready: 0, existing: 2, wrong: 0 }); expect(await uploadRecords(t.accountant, u.id)).toMatchObject({ waiting: 2, states: [["draft", 2]] });
    const pay = `Receipt,Customer,Date,Bank account,Amount received,Invoice\nR1,C001,2026-12-20,${t.bank.name},1000,OLD-1`; expect((await check("receipts", pay)).mistakes[0].text).toMatch(/not posted yet/);
    await postInvoice(t.accountant, one); expect(await postUpload(t.accountant, u.id)).toBe(1); await ok("receipts", pay, 1, t.accountant); expect((await t.db.select().from(s.arInvoices).where(eq(s.arInvoices.id, one)))[0].amountPaid).toBe("1000.00");
    const [last] = await listUploads(t.admin); expect(last).toMatchObject({ label: "Customer receipts", canUndo: false }); await expect(undoUpload(t.admin, last.id)).rejects.toThrow(/already posted/);
    expect((await check("receipts", pay.replace("1000", "99999999").replace("R1", "R2"))).mistakes[0].text).toMatch(/exceeds its balance/);
  });
  it("bills, payments, orders and claims", async () => {
    const bill = "Bill,Supplier,Date,Supplier invoice no,Item,Quantity,Price\n1,V001,2026-12-10,SI-77,PUMP-01,3,60000\n2,V001,2026-12-10,,PUMP-01,1,60000", u = await ok("bills", bill, 2, t.accountant), [one] = await ids(u.id);
    expect((await check("bills", bill)).existing).toBe(2); await postBill(t.accountant, one);
    const pay = `Payment,Supplier,Date,Bank account,Bill\nP1,V001,2026-12-22,${t.bank.name},SI-77`, p = await ok("payments", pay, 1, t.accountant), [paid] = await t.db.select().from(s.apPayments).where(eq(s.apPayments.id, (await ids(p.id))[0])); expect(paid.status).toBe("pending_approval");
    expect(await undoUpload(t.accountant, p.id)).toBe(1); await expect(undoUpload(t.accountant, u.id)).rejects.toThrow(/already posted/);
    const o = await ok("orders", "Order,Supplier,Date,Item,Quantity,Price\nPO9,V001,2026-12-10,PUMP-01,3,60000", 1, t.accountant); expect(await undoUpload(t.accountant, o.id)).toBe(1);
    const [acc] = [await t.account("6200")]; await ok("expenseCategories", `Name,Expense account,Limit on one line\nTaxi,${acc.code},5000`, 1, t.accountant);
    const claim = "Claim,Employee,Purpose,Claim date,Spent on,Category,Details,Amount\n1,Bilal,Visit,2026-12-20,2026-12-19,Taxi,To client,1500\n1,,,,2026-12-19,taxi,Back,900", cl = await ok("claims", claim, 1, t.approver); expect((await t.db.select().from(s.expenseClaims).where(eq(s.expenseClaims.id, (await ids(cl.id))[0])))[0].total).toBe("2400.00");
    expect((await check("claims", claim.replace("900", "9000"))).mistakes).toEqual([{ row: 3, text: expect.stringMatching(/^Taxi is limited/) }]); expect(await undoUpload(t.approver, cl.id)).toBe(1);
  });
});

it("stock, bills of materials, banks, transfers, rates, assets", async () => {
  await ok("items", "Code,Name,Goods or service,Keep in stock\nSTK1,Steel rod,Goods,Yes\nSTK2,Steel frame,Goods,Yes", 2, t.accountant);
  const [loc] = await t.db.select().from(s.locations), st = await ok("stock", `Entry,Type,Date,Location,Reason,Item,Quantity,Cost of one unit\n1,Opening,2026-12-01,${loc.code},Opening,STK1,10,500\n1,,,,,STK2,4,900`, 1, t.accountant); expect((await t.db.select().from(s.stockDocs).where(eq(s.stockDocs.id, (await ids(st.id))[0])))[0]).toMatchObject({ status: "pending_approval", accountId: null }); expect(await undoUpload(t.accountant, st.id)).toBe(1);
  const b = await ok("boms", "Finished item,One batch makes,Material,Quantity,Scrap %\nSTK2,1,STK1,3,2%", 1, t.accountant); await expect(undoUpload(t.accountant, (await listUploads(t.admin)).find((x) => x.label === "Items")!.id)).rejects.toThrow(/STK1 is already used|STK2 is already used/); expect(await undoUpload(t.accountant, b.id)).toBe(1);
  await ok("accounts", "Code,Name\n1036,Second bank", 1); const bk = await ok("banks", "Name,Bank,Ledger account\nSecond bank,HBL,1036", 1);
  await ok("transfers", `From,To,Date,Amount\n${t.bank.name},1036,2026-12-12,500`, 1, t.accountant); await expect(undoUpload(t.admin, bk.id)).rejects.toThrow(/used elsewhere/);
  const rates = "Currency,Date,Rate\nAED,2026-12-01,75.80\nAED,2026-12-02,75.9", r = await ok("rates", rates, 2, t.accountant); expect((await check("rates", rates)).existing).toBe(2); expect((await check("rates", rates.replace("75.80", "80"))).mistakes[0].text).toMatch(/already a AED rate/); expect(await undoUpload(t.accountant, r.id)).toBe(2);
  const cat = await ok("assetCategories", "Code,Name,Asset account,Accumulated depreciation account,Depreciation expense account,Method,Life in months\nTST,Test kit,1530,1630,6300,Straight line,48", 1);
  await ok("assets", "Description,Category,In service from,Cost,Paid from account\nPrinter,Test kit,2026-12-05,\"Rs 90,000\",1020", 1, t.accountant); const [a] = await t.db.select().from(s.fixedAssets).where(eq(s.fixedAssets.description, "Printer")); expect(a).toMatchObject({ cost: "90000.00", lifeMonths: 48 }); expect(a.additionJournalId).toBeTruthy(); await expect(undoUpload(t.admin, cat.id)).rejects.toThrow(/used elsewhere/);
});

it("people, projects and registers", async () => {
  const d = await ok("departments", "Code,Name\nMKTG,Marketing\nQAQ,Quality", 2), l = await ok("locations", "Code,Name,Province\nMUX,Multan,Punjab", 1); expect((await check("departments", "Code,Name\nmktg,Marketing\nQAQ,Other")).mistakes[0]).toEqual({ row: 3, text: "Code QAQ is already used by Quality" });
  const e = await ok("employees", "Employee no,Name,Joined on,Basic pay,Department,CNIC,EOBI\nE901,Sara Ali,2026-07-01,\"80,000\",MKTG,4210112345679,yes", 1, t.accountant), [who] = await t.db.select().from(s.employees).where(eq(s.employees.code, "E901")); expect(who).toMatchObject({ cnic: "42101-1234567-9", eobi: true, joinDate: "2026-07-01" });
  await expect(undoUpload(t.admin, d.id)).rejects.toThrow(/MKTG is already used elsewhere/); expect(await undoUpload(t.accountant, e.id)).toBe(1); expect(await undoUpload(t.admin, d.id)).toBe(2); expect(await undoUpload(t.admin, l.id)).toBe(1);
  expect((await check("employees", "Employee no,Name,Joined on,Basic pay,Other pay items\nE902,Ali,2026-07-01,1,Moon allowance 500")).mistakes[0].text).toMatch(/Moon allowance.*not in Pay items/);
  await ok("projects", "Code,Name,Starts\nP77,Fit-out,2026-12-01", 1, t.accountant); const ts = await ok("timesheets", "Project,Date,Person,Hours\nP77,2026-12-03,Bilal,8\nP77,2026-12-04,Bilal,7.5", 2, t.accountant); expect(await undoUpload(t.accountant, ts.id)).toBe(2);
  const reg = "Review,Supplier,Quality,Delivery,Risk,Next review\nYearly review,V001,good,On time,Low,31/12/2026"; const g = await ok("reg:supplier-reviews", reg, 1, t.accountant); expect((await check("reg:supplier-reviews", reg)).existing).toBe(1);
  const [rec] = await t.db.select().from(s.registerRecords).where(eq(s.registerRecords.id, (await ids(g.id))[0])); expect(rec).toMatchObject({ register: "supplier-reviews", dueDate: "2026-12-31", status: "approved supplier", data: { quality: "Good", supplier: String((await t.party("V001")).id) } }); expect(await undoUpload(t.accountant, g.id)).toBe(1);
  expect((await check("reg:supplier-reviews", reg.replace("good", "Superb").replace("V001", "V999"))).mistakes.map((m) => m.text).join()).toMatch(/V999.*Superb/);
});

it("is refused without the right, or when the screen is not among the person's responsibilities", async () => {
  const text = "Employee no,Name,Joined on,Basic pay\nE1,Ali,2026-07-01,1", noPay = { ...t.accountant, responsibilities: ["GL_SUPER"] } as Ctx;
  await expect(check("journals", "Journal,Date,Description,Account\n1,2026-12-01,x,6100", t.approver)).rejects.toThrow(/not allowed/); await expect(check("employees", text, noPay)).rejects.toThrow(/not in your responsibilities/); await expect(check("reg:nothing", text)).rejects.toThrow(/Choose what/); await expect(check("constructor", text)).rejects.toThrow(/Choose what/);
  expect(kindsFor(noPay).map((k) => k.key)).not.toContain("employees"); expect((await listUploads(noPay)).some((u) => u.label === "Employees")).toBe(false); expect((await listUploads(t.admin)).some((u) => u.label === "Employees")).toBe(true);
  const [e] = await t.db.select().from(s.uploads).where(and(eq(s.uploads.kind, "employees"))); await expect(undoUpload(noPay, e.id)).rejects.toThrow(/not in your responsibilities/);
});

it("checks 1,000 journals in reasonable time", async () => {
  const text = `Journal,Date,Description,Account,Debit,Credit\n${Array.from({ length: 1000 }, (_, i) => `${i},2026-12-15,Bulk ${i},6100,${i + 1},\n${i},,,1020,,${i + 1}`).join("\n")}`, from = Date.now(); expect(await check("journals", text)).toMatchObject({ ready: 1000, wrong: 0 }); console.log(`1,000 journals checked in ${Date.now() - from} ms`);
}, 90_000);
