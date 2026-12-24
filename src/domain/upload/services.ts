/**
 * Uploads that go through the service of their own screen: journals, invoices, bills, payments, employees, registers…
 * A check is a trial run: everything is really saved inside one transaction, which is then taken back. So the closed
 * month, the credit balance and every other rule of the screen applies to a file as well, with no second copy of it.
 */
import { and, eq, inArray, ne } from "drizzle-orm";
import {
  accounts, apBills, apPayments, arInvoices, assetCategories, bankAccounts, boms, departments, employeeSalaries, employees, exchangeRates, expenseCategories, expenseClaims, fixedAssets, items, journals, locations, parties, payComponents, projects, purchaseOrders, registerRecords,
  stockDocs, timesheets, users, whtCategories,
} from "@/db/schema";
import type { Tx } from "@/db/client";
import type { Ctx } from "../core/context";
import { DomainError, assert, translateDbError } from "../core/errors";
import { audit } from "../core/audit";
import { within } from "../core/tx";
import { D } from "../money";
import { cancelBill, createBill } from "../ap/bills";
import { cancelPayment, createPayment } from "../ap/payments";
import { closePurchaseOrder, savePurchaseOrder } from "../ap/purchase-orders";
import { cancelInvoice, createInvoice } from "../ar/invoices";
import { createReceipt } from "../ar/receipts";
import { createTransfer, saveBank } from "../cm/cash";
import { saveClaim, saveExpenseCategory } from "../expenses";
import { addAsset, saveCategory } from "../fa/assets";
import { saveRate } from "../fx";
import { createUploadedJournal, discardJournal, reverseJournal } from "../gl/journals";
import { cancelStockDoc, createStockDoc } from "../inv/docs";
import { saveBom } from "../inv/manufacturing";
import { saveEmployee } from "../pay/people";
import { enterTime, saveProject } from "../projects";
import { REGISTERS, saveRecord } from "../registers";
import { saveDepartment, saveLocation } from "../setup";
import { registerOfKind } from "./catalog";
import { GOODS, PROVINCE, PROVINCES, TAX, TAXES, YES, amount, low, pick, readDate, type Cells } from "./cells";
import type { DocKey } from "./doc-kinds";
import type { UploadKind } from "./kinds";

export type Row = { n: number; c: Cells };
export type Unit = { key: string; rows: Row[] };
/** What one unit of the file (a row, or the rows of one document) turns into. */
export type Plan = {
  code: string; name: string; detail: string; run: (c: Ctx) => Promise<number>;
  /** Two units with the same value are the same record. */ same?: string;
  /** Already in the system, so left alone. */ existing?: string;
};
export type Fail = (n: number, m: string) => void;

type Named = { id: number; code?: string | null; name: string; off?: boolean; other?: (string | null)[] };
const names = (l: Named[]) => l.filter((x) => !x.off).slice(0, 8).map((x) => x.code ?? x.name).join(", ") + (l.length > 8 ? "…" : "");

/** Reads the cells of one row, reporting what is wrong with each. Mistakes give a harmless value, because nothing is saved then. */
function reader(def: UploadKind, row: Row, fail: Fail, monthFirst: boolean) {
  const bad = (m: string) => fail(row.n, m), v = (k: string) => row.c[k] ?? "", label = (k: string) => def.columns.find((x) => x.key === k)?.label ?? k;
  return {
    v, bad, n: row.n,
    text: (k: string) => v(k) || null,
    day: (k: string) => { if (!v(k)) return null; const d = readDate(v(k), monthFirst); if (!d) bad(`${label(k)} "${v(k)}" is not a date. Write it like 2026-12-31 or 31/12/2026`); return d; },
    num: (k: string, dp = 2, signed = false) => amount(v(k), label(k), bad, dp, signed),
    percent: (k: string) => amount(v(k).replace(/\s*%$/, ""), label(k), bad, 4),
    yes: (k: string, blank = false) => pick(v(k), YES, blank, bad, label(k), "Yes or No") ?? false,
    whole: (k: string) => { if (!v(k)) return null; if (/^\d{1,5}$/.test(v(k))) return Number(v(k)); bad(`${label(k)} "${v(k)}" must be a whole number`); return null; },
    word: <T,>(k: string, map: Record<string, T>, choices: string) => pick(v(k), map, null, bad, label(k), choices),
    one: (k: string, list: Named[], where: string) => {
      const s = v(k); if (!s) return null; const l = s.toLowerCase(), hit = list.find((x) => x.code?.toLowerCase() === l) ?? list.find((x) => x.other?.some((o) => o?.toLowerCase() === l));
      const same = hit ? [] : list.filter((x) => low(x.name) === low(s)), x = hit ?? (same.length === 1 ? same[0] : undefined) ?? list.find((y) => !!y.code && y.code.toLowerCase() === l.split(/\s/)[0]);
      if (same.length > 1) bad(`${label(k)} "${s}" matches more than one. Use its code`); else if (!x) bad(`${label(k)} "${s}" is not in ${where}${list.length && list.length <= 12 ? `. Choose ${names(list)}` : ""}`); else if (x.off) bad(`${label(k)} "${s}" is not in use any more`);
      return x?.id ?? null;
    },
  };
}

type Lists = Awaited<ReturnType<typeof load>>;
/** Everything the rows of this kind can point to, read once. */
async function load(tx: Tx, ctx: Ctx, kind: string) {
  const co = ctx.companyId, reg = registerOfKind(kind), types = new Set(reg ? REGISTERS[reg].fields.map((f) => f.type) : []);
  const want = <T,>(on: boolean, q: () => Promise<T[]>) => (on ? q() : Promise.resolve([] as T[])), is = (...k: DocKey[]) => k.includes(kind as DocKey);
  const accs = await want(!reg, async () => tx.select().from(accounts).where(eq(accounts.companyId, co)));
  const ps = await want(!reg || types.has("customer") || types.has("supplier"), async () => tx.select().from(parties).where(eq(parties.companyId, co))), party = (p: (typeof ps)[number]): Named => ({ id: p.id, code: p.code, name: p.legalName, off: !p.isActive });
  const banks = await want(is("receipts", "payments", "banks", "transfers") || types.has("bank"), async () => tx.select().from(bankAccounts).where(eq(bankAccounts.companyId, co)));
  const assets = await want(types.has("asset"), async () => tx.select().from(fixedAssets).where(eq(fixedAssets.companyId, co)));
  const allAccs = banks.length && !accs.length ? await tx.select().from(accounts).where(eq(accounts.companyId, co)) : accs;
  const named = <T extends { id: number; code: string; name: string }>(l: T[], off: (x: T) => boolean) => l.map((x) => ({ id: x.id, code: x.code, name: x.name, off: off(x) }));
  const deps = await want(!reg, async () => tx.select().from(departments).where(eq(departments.companyId, co))), locs = await want(!reg, async () => tx.select().from(locations).where(eq(locations.companyId, co))), prj = await want(!reg, async () => tx.select().from(projects).where(eq(projects.companyId, co)));
  return {
    accs, deps, locs, prj, banks, kind,
    accounts: named(accs, (x) => !x.isActive), departments: named(deps, (x) => !x.isActive), locations: named(locs, (x) => !x.isActive), projects: named(prj, (x) => x.status === "closed"),
    customers: ps.filter((p) => p.isCustomer).map(party), suppliers: ps.filter((p) => p.isVendor).map(party),
    // A ledger account can stand for its bank only when it belongs to one bank.
    bankList: banks.map((b): Named => ({ id: b.id, name: b.name, off: !b.isActive, other: [b.iban, banks.filter((x) => x.glAccountId === b.glAccountId).length === 1 ? allAccs.find((a) => a.id === b.glAccountId)?.code ?? null : null] })),
    items: named(await want(is("invoices", "bills", "orders", "stock", "boms"), async () => tx.select().from(items).where(eq(items.companyId, co))), (x) => !x.isActive),
    assetList: assets.map((a): Named => ({ id: a.id, code: a.number, name: a.description, other: [a.tagNo] })),
    people: (await want(types.has("user"), async () => tx.select().from(users).where(eq(users.companyId, co)))).map((u): Named => ({ id: u.id, name: u.name, off: !u.isActive, other: [u.email] })),
    wht: (await want(is("bills"), async () => tx.select().from(whtCategories).where(and(eq(whtCategories.companyId, co), eq(whtCategories.taxType, "income_tax_wht"))))).map((w): Named => ({ id: w.id, code: w.code, name: w.name, other: [w.section] })),
    invoices: await want(is("invoices", "receipts"), async () => tx.select().from(arInvoices).where(and(eq(arInvoices.companyId, co), ne(arInvoices.status, "cancelled")))),
    bills: await want(is("bills", "payments"), async () => tx.select().from(apBills).where(and(eq(apBills.companyId, co), eq(apBills.docType, "bill"), ne(apBills.status, "cancelled")))),
    assetCats: await want(is("assets", "assetCategories"), async () => tx.select().from(assetCategories).where(eq(assetCategories.companyId, co))),
    expenseCats: await want(is("claims", "expenseCategories"), async () => tx.select().from(expenseCategories).where(eq(expenseCategories.companyId, co))),
    boms: await want(is("boms"), async () => tx.select().from(boms).where(and(eq(boms.companyId, co), eq(boms.isActive, true)))),
    rates: await want(is("rates"), async () => tx.select().from(exchangeRates).where(eq(exchangeRates.companyId, co))),
    employees: await want(is("employees"), async () => tx.select().from(employees).where(eq(employees.companyId, co))),
    pay: await want(is("employees"), async () => tx.select().from(payComponents).where(and(eq(payComponents.companyId, co), eq(payComponents.isActive, true)))),
    records: await want(!!reg, async () => tx.select().from(registerRecords).where(and(eq(registerRecords.companyId, co), eq(registerRecords.register, reg ?? "")))),
  };
}

type R = ReturnType<typeof reader>;
const COA = "the chart of accounts", DEPS = "Departments", LOCS = "Locations", PRJS = "Projects", CUST = "Customers", SUPP = "Suppliers", BANKS = "Bank accounts";
const rs = (v: string | number) => `Rs ${Number(v).toLocaleString("en", { minimumFractionDigits: 2 })}`, many = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** Records with a code: the same code and name is already here; the same code with another name is a mistake. */
function coded(h: R, list: { code: string; name: string }[], code: string, name: string): Pick<Plan, "existing" | "same"> {
  const old = list.find((x) => x.code.toLowerCase() === code.toLowerCase()); if (old && low(old.name) !== low(name)) h.bad(`code ${code} is already used by ${old.name}`);
  return { same: code.toLowerCase(), existing: old && low(old.name) === low(name) ? `${old.code} ${old.name}` : undefined };
}
/** The item, details, quantity and price of an invoice, bill or order line. */
function supply(r: R, l: Lists) {
  const itemId = r.one("item", l.items, "Items"), kind = r.word("kind", GOODS, "Goods or Service"); if (!r.v("item") && !r.v("text")) r.bad("enter an item or details"); if (!r.v("item") && !r.v("kind")) r.bad("say whether it is goods or a service, because there is no item");
  return { itemId, description: r.v("text") || l.items.find((x) => x.id === itemId)?.name || "", kind: kind ?? undefined, quantity: r.num("qty", 4) ?? "0", unitPrice: r.num("price", 4) ?? "0", accountId: r.one("account", l.accounts, COA) };
}
const total = (ls: { quantity: string; unitPrice: string }[]) => rs(ls.reduce((a, x) => a.plus(D(x.quantity).times(x.unitPrice)), D(0)).toFixed(2));

const MAKE: Record<DocKey, (h: R, ls: R[], l: Lists, key: string) => Plan> = {
  journals: (h, ls, l, key) => {
    const journalDate = h.day("date") ?? "", description = h.v("text"), autoReverseOn = h.day("reverse"); let dr = D(0), cr = D(0);
    const lines = ls.map((r) => {
      const debit = r.num("debit") ?? "0", credit = r.num("credit") ?? "0"; if (D(debit).gt(0) === D(credit).gt(0)) r.bad("enter a debit or a credit, not both"); dr = dr.plus(debit); cr = cr.plus(credit);
      const accountId = r.one("account", l.accounts, COA), a = l.accs.find((x) => x.id === accountId); if (a?.isControl) r.bad(`${a.code} ${a.name} is a control account, kept by its own documents`);
      return { accountId: accountId ?? undefined, debit, credit, description: r.text("note"), departmentId: r.one("department", l.departments, DEPS), locationId: r.one("location", l.locations, LOCS), projectId: r.one("project", l.projects, PRJS) };
    });
    if (!dr.eq(cr)) h.bad(`journal ${key} is out of balance by ${rs(dr.minus(cr).abs().toFixed(2))}`);
    return { code: key, name: description, detail: `${journalDate}, ${many(lines.length, "line")}, ${rs(dr.toFixed(2))}`, run: async (c) => (await createUploadedJournal(c, { journalDate, description, autoReverseOn, lines })).id };
  },
  invoices: (h, ls, l, key) => {
    const customerId = h.one("customer", l.customers, CUST) ?? 0, invoiceDate = h.day("date") ?? "", dueDate = h.day("due"), placeOfSupply = h.word("place", PROVINCE, PROVINCES), lines = ls.map((r) => ({ ...supply(r, l), taxCategory: r.word("tax", TAX, TAXES) ?? undefined }));
    if (dueDate && dueDate < invoiceDate) h.bad("the due date is before the invoice date");
    const old = l.invoices.find((x) => x.customerId === customerId && x.docType === "invoice" && x.reference?.toLowerCase() === key.toLowerCase());
    const head = { customerId, invoiceDate, dueDate, placeOfSupply, locationId: h.one("location", l.locations, LOCS), departmentId: h.one("department", l.departments, DEPS), projectId: h.one("project", l.projects, PRJS), reference: key, notes: h.text("notes") };
    return { code: key, name: l.customers.find((x) => x.id === customerId)?.name ?? "", detail: `${invoiceDate}, ${total(lines)} before tax`, existing: old && `${key} is ${old.number}`, run: (c) => createInvoice(c, { ...head, lines }) as Promise<number> };
  },
  receipts: (h, ls, l, key) => {
    const customerId = h.one("customer", l.customers, CUST) ?? 0, cash = h.num("amount") ?? "0", wht = h.num("wht") ?? "0", stw = h.num("stw") ?? "0", gross = D(cash).plus(wht).plus(stw), receiptDate = h.day("date") ?? "";
    const allocations = ls.flatMap((r) => {
      const no = r.v("invoice").toLowerCase(), applied = r.num("applied"); if (!no) { if (ls.length > 1 || applied) r.bad("enter the invoice this row pays"); return []; }
      const inv = l.invoices.filter((x) => x.customerId === customerId && x.docType !== "credit_note" && (x.number.toLowerCase() === no || x.reference?.toLowerCase() === no)); if (customerId && inv.length !== 1) r.bad(inv.length ? `"${r.v("invoice")}" matches more than one invoice. Use our invoice number` : `invoice "${r.v("invoice")}" was not found for this customer`); else if (inv[0]?.status === "draft") r.bad(`invoice ${inv[0].number} is not posted yet`);
      if (!applied && ls.length > 1) r.bad("enter the amount for this invoice"); return inv[0] ? [{ invoiceId: inv[0].id, amount: applied ?? gross.toFixed(2) }] : [];
    });
    const input = { customerId, receiptDate, bankAccountId: h.one("bank", l.bankList, BANKS) ?? 0, amountReceived: cash, whtDeducted: wht, stWithheld: stw, certificateNo: h.text("certificate"), instrumentNo: h.text("cheque"), allocations };
    return { code: key, name: l.customers.find((x) => x.id === customerId)?.name ?? "", detail: `${receiptDate}, ${rs(gross.toFixed(2))}`, run: async (c) => (await createReceipt(c, input))!.id };
  },
  bills: (h, ls, l, key) => {
    const vendorId = h.one("supplier", l.suppliers, SUPP) ?? 0, billDate = h.day("date") ?? "", dueDate = h.day("due"), no = h.v("no") || key, placeOfSupply = h.word("place", PROVINCE, PROVINCES), lines = ls.map((r) => ({ ...supply(r, l), taxCategory: r.word("tax", TAX, TAXES) ?? undefined }));
    if (dueDate && dueDate < billDate) h.bad("the due date is before the bill date");
    const old = l.bills.find((x) => x.vendorId === vendorId && x.supplierInvoiceNo.toLowerCase() === no.toLowerCase()), head = { vendorId, billDate, dueDate, supplierInvoiceNo: no, supplierFbrInvoiceNo: h.text("fbr"), whtCategoryId: h.one("wht", l.wht, "the withholding types"), placeOfSupply, locationId: h.one("location", l.locations, LOCS), departmentId: h.one("department", l.departments, DEPS), projectId: h.one("project", l.projects, PRJS), notes: h.text("notes") };
    return { code: key, name: l.suppliers.find((x) => x.id === vendorId)?.name ?? "", detail: `${billDate}, ${total(lines)} before tax`, same: `${vendorId}|${no.toLowerCase()}`, existing: old && `${no} is ${old.number}`, run: (c) => createBill(c, { ...head, lines }) as Promise<number> };
  },
  payments: (h, ls, l, key) => {
    const vendorId = h.one("supplier", l.suppliers, SUPP) ?? 0, paymentDate = h.day("date") ?? ""; let sum = D(0);
    const allocations = ls.flatMap((r) => {
      const no = r.v("bill").toLowerCase(), paid = r.num("amount"), found = l.bills.filter((x) => x.vendorId === vendorId && (x.number.toLowerCase() === no || x.supplierInvoiceNo.toLowerCase() === no));
      if (vendorId && no && found.length !== 1) r.bad(found.length ? `"${r.v("bill")}" matches more than one bill. Use our bill number` : `bill "${r.v("bill")}" was not found for this supplier`); const b = found[0]; if (!b) return []; if (b.status === "draft") r.bad(`bill ${b.number} is not posted yet`);
      const amt = paid ?? D(b.total).minus(b.amountPaid).toFixed(2); if (b.status === "posted" && D(amt).lte(0)) r.bad(`bill ${b.number} has nothing left to pay`); sum = sum.plus(amt); return [{ billId: b.id, amount: amt }];
    });
    if (new Set(allocations.map((a) => a.billId)).size < allocations.length) h.bad("the same bill is on this payment twice");
    const input = { vendorId, paymentDate, bankAccountId: h.one("bank", l.bankList, BANKS) ?? 0, instrumentNo: h.text("cheque"), allocations };
    return { code: key, name: l.suppliers.find((x) => x.id === vendorId)?.name ?? "", detail: `${paymentDate}, ${rs(sum.toFixed(2))}`, run: async (c) => (await createPayment(c, input))!.id };
  },
  orders: (h, ls, l, key) => {
    const vendorId = h.one("supplier", l.suppliers, SUPP) ?? 0, orderDate = h.day("date") ?? "", lines = ls.map((r) => supply(r, l)), note = h.v("notes");
    const input = { vendorId, orderDate, expectedDate: h.day("expected"), locationId: h.one("location", l.locations, LOCS), departmentId: h.one("department", l.departments, DEPS), notes: [`Order ${key}`, note].filter(Boolean).join(". "), lines };
    return { code: key, name: l.suppliers.find((x) => x.id === vendorId)?.name ?? "", detail: `${orderDate}, ${total(lines)}`, run: (c) => savePurchaseOrder(c, input) as Promise<number> };
  },
  claims: (h, ls, l, key) => {
    const claimDate = h.day("date") ?? "", cats = l.expenseCats.map((x): Named => ({ id: x.id, name: x.name, off: !x.isActive })), lines = ls.map((r) => ({ expenseDate: r.day("spent") ?? "", categoryId: r.one("category", cats, "Expense categories") ?? 0, description: r.v("text"), receiptNo: r.text("receipt"), amount: r.num("amount") ?? "0" }));
    const input = { employee: h.v("employee"), purpose: h.v("purpose"), claimDate, departmentId: h.one("department", l.departments, DEPS), projectId: h.one("project", l.projects, PRJS), lines };
    return { code: key, name: input.employee, detail: `${input.purpose}, ${rs(lines.reduce((a, x) => a.plus(x.amount), D(0)).toFixed(2))}`, run: (c) => saveClaim(c, input) as Promise<number> };
  },
  stock: (h, ls, l, key) => {
    const kind = h.word("type", { opening: "opening", "opening stock": "opening", adjustment: "adjustment", "stock adjustment": "adjustment", issue: "issue", "issue for own use": "issue", transfer: "transfer" } as const, "Opening, Adjustment, Issue or Transfer") ?? "opening", docDate = h.day("date") ?? "", accountId = h.one("account", l.accounts, COA);
    if (kind === "transfer" && !h.v("to")) h.bad("To location is blank"); if (kind === "issue" && !h.v("account")) h.bad("Other account is blank: enter the expense account to charge");
    const lines = ls.map((r) => { const unitCost = r.num("cost", 4); if (kind === "opening" && r.v("cost") === "") r.bad("Cost of one unit is blank"); return { itemId: r.one("item", l.items, "Items"), quantity: r.num("qty", 4, kind === "adjustment"), unitCost }; });
    const input = { kind, docDate, locationId: h.one("location", l.locations, LOCS), toLocationId: h.one("to", l.locations, LOCS), accountId, departmentId: h.one("department", l.departments, DEPS), reason: h.v("reason"), alreadyInLedger: kind === "opening" && !h.v("account"), lines };
    return { code: key, name: input.reason, detail: `${kind[0].toUpperCase()}${kind.slice(1)}, ${docDate}, ${many(lines.length, "item")}`, run: (c) => createStockDoc(c, input) as Promise<number> };
  },
  boms: (h, ls, l, key) => {
    const itemId = h.one("product", l.items, "Items") ?? 0, name = l.items.find((x) => x.id === itemId)?.name ?? "", lines = ls.map((r) => ({ itemId: r.one("material", l.items, "Items") ?? 0, quantity: r.num("qty", 4) ?? "0", scrapPercent: r.percent("scrap") ?? "", standardCost: r.num("cost", 4) ?? "" }));
    const input = { itemId, outputQty: h.num("makes", 4) ?? "0", labourHours: h.num("hours", 4) ?? "", labourRate: h.num("labour") ?? "", overheadRate: h.num("overhead") ?? "", lines };
    return { code: key, name, detail: many(lines.length, "material"), same: String(itemId), existing: l.boms.some((b) => b.itemId === itemId) ? `${name} already has one. Change it on its own page` : undefined, run: (c) => saveBom(c, input) };
  },
  assets: (h, _ls, l) => {
    const cats = l.assetCats.map((x): Named => ({ id: x.id, code: x.code, name: x.name, off: !x.isActive })), inServiceDate = h.day("date") ?? "", cost = h.num("cost") ?? "0", offset = h.one("offset", l.accounts, COA) ?? 0; if (l.accs.find((a) => a.id === offset)?.isControl) h.bad("Paid from account is a control account. Enter these through Supplier bills");
    const input = { description: h.v("name"), categoryId: h.one("category", cats, "Asset categories") ?? 0, inServiceDate, cost, offsetAccountId: offset, residualValue: h.num("residual") ?? undefined, lifeMonths: h.whole("life"), tagNo: h.text("tag"), serialNo: h.text("serial"), locationId: h.one("location", l.locations, LOCS), departmentId: h.one("department", l.departments, DEPS), custodian: h.text("custodian"),
      vendorId: h.one("supplier", l.suppliers, SUPP), invoiceNo: h.text("invoice"), invoiceDate: h.day("invoiceDate"), projectId: h.one("project", l.projects, PRJS) };
    return { code: input.tagNo ?? "", name: input.description, detail: `${inServiceDate}, ${rs(cost)}`, run: (c) => addAsset(c, input) as Promise<number> };
  },
  assetCategories: (h, _ls, l) => {
    const code = h.v("code"), name = h.v("name"), method = h.v("method") ? h.word("method", { "straight line": "straight_line", "reducing balance": "reducing_balance", "declining balance": "reducing_balance", "double declining": "double_declining", "sum of years": "sum_of_years", "sum of years digits": "sum_of_years", units: "units", "units of production": "units", none: "none", land: "none" } as const, "Straight line, Reducing balance, Double declining, Sum of years, Units or None") ?? "straight_line" : "straight_line";
    const input = { code, name, assetAccountId: h.one("asset", l.accounts, COA) ?? 0, accumAccountId: h.one("accum", l.accounts, COA), expenseAccountId: h.one("expense", l.accounts, COA), method, lifeMonths: h.whole("life"), rbRate: h.percent("rate"), taxRate: h.percent("taxRate") };
    return { code, name, detail: h.v("method") || "Straight line", ...coded(h, l.assetCats, code, name), run: (c) => saveCategory(c, input) as Promise<number> };
  },
  expenseCategories: (h, _ls, l) => {
    const name = h.v("name"), old = l.expenseCats.find((x) => low(x.name) === low(name)), input = { name, accountId: h.one("account", l.accounts, COA) ?? 0, lineLimit: h.num("limit"), receiptAbove: h.num("above"), isActive: true };
    return { code: "", name, detail: h.v("account"), same: low(name), existing: old?.name, run: (c) => saveExpenseCategory(c, input) as Promise<number> };
  },
  banks: (h, _ls, l) => {
    const name = h.v("name"), iban = h.v("iban").replace(/\s/g, "").toUpperCase() || null, old = l.banks.find((x) => low(x.name) === low(name)), taken = iban && l.banks.find((x) => x.iban === iban && x !== old); if (taken) h.bad(`that IBAN already belongs to ${taken.name}`);
    const currency = h.v("currency").toUpperCase() || "PKR", input = { name, bankName: h.text("bank"), iban, glAccountId: h.one("account", l.accounts, COA) ?? 0, currency };
    return { code: h.v("account"), name, detail: [input.bankName, currency].filter(Boolean).join(", "), same: low(name), existing: old?.name, run: (c) => saveBank(c, input) as Promise<number> };
  },
  transfers: (h, _ls, l) => {
    const date = h.day("date") ?? "", amt = h.num("amount") ?? "0", input = { fromBankId: h.one("from", l.bankList, BANKS) ?? 0, toBankId: h.one("to", l.bankList, BANKS) ?? 0, date, amount: amt, reference: h.text("reference") };
    return { code: h.v("reference"), name: `${h.v("from")} to ${h.v("to")}`, detail: `${date}, ${rs(amt)}`, run: (c) => createTransfer(c, input) as Promise<number> };
  },
  rates: (h, _ls, l) => {
    const currency = h.v("currency").toUpperCase(), date = h.day("date") ?? "", rate = h.num("rate", 6) ?? "0", old = l.rates.find((x) => x.currency === currency && x.rateDate === date); if (h.v("source").length > 40) h.bad("Source is longer than 40 characters");
    if (old && !D(old.rate).eq(rate)) h.bad(`there is already a ${currency} rate for ${date}: ${Number(old.rate)}. Change it on its own page`);
    return { code: currency, name: date, detail: `Rs ${rate}`, same: `${currency}|${date}`, existing: old && D(old.rate).eq(rate) ? `${currency} ${date}` : undefined, run: (c) => saveRate(c, { currency, date, rate, source: h.text("source") }) };
  },
  employees: (h, _ls, l) => {
    const code = h.v("code"), name = h.v("name"), joinDate = h.day("join") ?? "", basic = h.num("basic") ?? "0", from = h.v("from"); let month = joinDate.slice(0, 7);
    if (from) { const full = /^\d{4}-\d{1,2}$/.test(from) ? `${from.slice(0, 5)}${from.slice(5).padStart(2, "0")}` : (h.day("from") ?? "").slice(0, 7); if (full) month = full; }
    const items = h.v("extras").split(";").map((x) => x.trim()).filter(Boolean).flatMap((x) => {
      const m = /^(.*?)[\s:=]+((?:Rs\.?\s*)?[\d,]+(?:\.\d+)?)$/i.exec(x), comp = m && l.pay.find((p) => low(p.name) === low(m[1])); if (!m) h.bad(`write other pay items like House rent 20000; Medical 5000, not "${x}"`); else if (!comp) h.bad(`pay item "${m[1]}" is not in Pay items. Choose ${l.pay.map((p) => p.name).join(", ") || "none yet"}`);
      const a = m ? amount(m[2], "Pay item", h.bad) : null; return comp && a ? [{ componentId: comp.id, amount: a }] : [];
    });
    const input = { code, name, cnic: h.text("cnic"), designation: h.text("designation"), departmentId: h.one("department", l.departments, DEPS), locationId: h.one("location", l.locations, LOCS), joinDate, leaveDate: h.day("leave"), bankName: h.text("bank"), iban: h.text("iban"), eobi: h.yes("eobi"), eobiNo: h.text("eobiNo"), sessi: h.yes("sessi"),
      pfEmployee: h.percent("pfEmployee"), pfEmployer: h.percent("pfEmployer"), gratuity: h.yes("gratuity"), openingYear: h.whole("year"), openingTaxable: h.num("taxable"), openingTax: h.num("taxPaid"), openingGratuity: h.num("gratuityHeld") };
    return { code, name, detail: [input.designation, `from ${month}`].filter(Boolean).join(", "), ...coded(h, l.employees, code, name), run: (c) => saveEmployee(c, input, null, { from: month, basic, items }) as Promise<number> };
  },
  departments: (h, _ls, l) => { const code = h.v("code").toUpperCase(), name = h.v("name"); return { code, name, detail: "", ...coded(h, l.deps, code, name), run: (c) => saveDepartment(c, { code, name }) as Promise<number> }; },
  locations: (h, _ls, l) => { const code = h.v("code").toUpperCase(), name = h.v("name"), province = h.word("province", PROVINCE, PROVINCES) ?? "sindh"; return { code, name, detail: h.v("province"), ...coded(h, l.locs, code, name), run: (c) => saveLocation(c, { code, name, province }) as Promise<number> }; },
  projects: (h, _ls, l) => {
    const code = h.v("code").toUpperCase(), name = h.v("name"), input = { code, name, customerId: h.one("customer", l.customers, CUST), manager: h.text("manager"), departmentId: h.one("department", l.departments, DEPS), startDate: h.day("start") ?? "", endDate: h.day("end"), contractValue: h.num("value") ?? "", forecastCost: h.num("cost") };
    return { code, name, detail: input.startDate, ...coded(h, l.prj, code, name), run: (c) => saveProject(c, input) };
  },
  timesheets: (h, _ls, l) => {
    const input = { projectId: h.one("project", l.projects, PRJS) ?? 0, workDate: h.day("date") ?? "", person: h.v("person"), hours: h.num("hours") ?? "0", costRate: h.num("rate") ?? "", billable: h.yes("billable", true), note: h.text("note") };
    return { code: h.v("project"), name: input.person, detail: `${input.workDate}, ${input.hours} hours`, run: (c) => enterTime(c, input) };
  },
};

function makeRecord(register: string, h: R, l: Lists): Plan {
  const def = REGISTERS[register], title = h.v("title"), dueDate = h.day("due"), amt = h.num("amount"), data: Record<string, string> = {}, want = h.v("status"), status = want ? def.statuses.find((x) => low(x) === low(want)) : def.statuses[0]; if (!status) h.bad(`Status "${want}" is not one of ${def.statuses.join(", ")}`);
  for (const f of def.fields) {
    const k = `f_${f.key}`, list = f.type === "customer" ? l.customers : f.type === "supplier" ? l.suppliers : f.type === "bank" ? l.bankList : f.type === "asset" ? l.assetList : f.type === "user" ? l.people : null; if (!h.v(k)) continue;
    if (list) data[f.key] = String(h.one(k, list, f.type === "user" ? "the users of this system" : `${f.type === "bank" ? "Bank account" : f.type === "asset" ? "Fixed asset" : f.type === "customer" ? "Customer" : "Supplier"}s`) ?? ""); else if (f.type === "date") data[f.key] = h.day(k) ?? ""; else if (f.type === "number") data[f.key] = amount(h.v(k), f.label, h.bad, 6, true) ?? "";
    else if (f.type === "select") { const o = f.options!.find((x) => low(x) === low(h.v(k))); if (!o) h.bad(`${f.label} "${h.v(k)}" is not one of ${f.options!.join(", ")}`); data[f.key] = o ?? ""; } else data[f.key] = h.v(k);
  }
  const plain = (d: Record<string, string>) => JSON.stringify(Object.entries(d).filter(([, v]) => v).sort(([a], [b]) => (a < b ? -1 : 1))), same = `${low(title)}|${dueDate ?? ""}|${plain(data)}`;
  const old = l.records.find((r) => `${low(r.title)}|${r.dueDate ?? ""}|${plain(r.data)}` === same);
  return { code: "", name: title, detail: [status, dueDate].filter(Boolean).join(", "), same, existing: old?.title, run: (c) => saveRecord(c, register, { title, dueDate, amount: amt, status: status ?? "", data }) };
}

/** Turns the units of a file into plans. `head` is the first row of a document, with cells filled in from its later rows. */
export async function planner(tx: Tx, ctx: Ctx, kind: string, def: UploadKind, fail: Fail, monthFirst: boolean) {
  const lists = await load(tx, ctx, kind), register = registerOfKind(kind);
  return (unit: Unit, head: Row): Plan => { const h = reader(def, head, fail, monthFirst), ls = unit.rows.map((r) => reader(def, r, fail, monthFirst)); return register ? makeRecord(register, h, lists) : MAKE[kind as DocKey](h, ls, lists, unit.key); };
}

const cause = (e: unknown) => ((e as { cause?: unknown })?.cause ?? e) as { code?: string; detail?: string };
/** Save one unit inside the caller's transaction. A broken rule comes back as text, and that unit alone is taken back. */
export async function saveOne(tx: Tx, ctx: Ctx, plan: Plan): Promise<{ id: number } | { error: string }> {
  try { return { id: await tx.transaction((sp) => plan.run(within(ctx, sp as unknown as Tx))) }; } catch (e) {
    if (e instanceof DomainError) return { error: e.message };
    const code = cause(e)?.code; if (code === "22001") return { error: "one of these texts is too long" }; if (code === "22003") return { error: "one of these numbers is too large" };
    if (code === "P0001" || code === "23505") try { translateDbError(e); } catch (x) { return { error: (x as Error).message }; }
    throw e;
  }
}

/** Where each kind is kept, how it is named in the change history, and which column names it in a message. */
const HOME = {
  journals: [journals, "journal", "number"], invoices: [arInvoices, "ar_invoice", "number"], bills: [apBills, "ap_bill", "number"], payments: [apPayments, "ap_payment", "number"], orders: [purchaseOrders, "purchase_order", "number"], claims: [expenseClaims, "expense_claim", "number"], stock: [stockDocs, "stock_doc", "number"],
  boms: [boms, "bom", "id"], assetCategories: [assetCategories, "asset_category", "code"], expenseCategories: [expenseCategories, "expense_category", "name"], banks: [bankAccounts, "bank_account", "name"], rates: [exchangeRates, "exchange_rate", "currency"], employees: [employees, "employee", "name"], departments: [departments, "department", "code"],
  locations: [locations, "location", "code"], projects: [projects, "project", "code"], timesheets: [timesheets, "timesheet", "person"],
} as const;

/** Take back what one upload added, through the same service that cancels each on its own page. Returns how many. */
export async function takeBack(tx: Tx, ctx: Ctx, kind: string, def: UploadKind, ids: number[], reason: string): Promise<number> {
  assert(!def.posts, `These ${def.many} are already posted to the ledger. Reverse each one on its own page.`);
  const home = registerOfKind(kind) ? ([registerRecords, "register_record", "title"] as const) : HOME[kind as keyof typeof HOME]; assert(home, "This upload cannot be undone.");
  const [table, entity, label] = home as unknown as [typeof journals, string, string], c = within(ctx, tx), rows: Record<string, unknown>[] = [];
  for (let i = 0; i < ids.length; i += 500) rows.push(...(await tx.select().from(table).where(and(eq(table.companyId, ctx.companyId), inArray(table.id, ids.slice(i, i + 500))))));
  const live = rows.filter((r) => r.status !== "cancelled" && !(kind === "journals" && r.status === "reversed")), stop = (r: Record<string, unknown>, why: string) => { throw new DomainError(`${String(r[label])} is already ${why}, so the upload cannot be undone. Deal with that one on its own page first.`); };
  const must: Partial<Record<string, string[]>> = { journals: ["draft", "posted"], invoices: ["draft"], bills: ["draft"], orders: ["draft"], claims: ["draft"], payments: ["pending_approval"], stock: ["draft", "pending_approval"], timesheets: ["submitted"] };
  for (const r of live) { const ok = must[kind]; if (ok && !ok.includes(String(r.status))) stop(r, String(r.status).replace("_", " ")); if (r.approvedBy && registerOfKind(kind)) stop(r, "approved"); }
  const own: Partial<Record<string, (id: number) => Promise<unknown>>> = { journals: (id) => { const j = live.find((r) => r.id === id)!; return j.status === "posted" ? reverseJournal(c, id, String(j.journalDate), reason) : discardJournal(c, id); }, invoices: (id) => cancelInvoice(c, id, reason), bills: (id) => cancelBill(c, id, reason), payments: (id) => cancelPayment(c, id, reason), orders: (id) => closePurchaseOrder(c, id, reason), stock: (id) => cancelStockDoc(c, id, reason) };
  for (const r of live) {
    const id = Number(r.id), f = own[kind]; if (f) { await f(id); continue; }
    try { if (kind === "employees") await tx.delete(employeeSalaries).where(eq(employeeSalaries.employeeId, id)); await tx.delete(table).where(eq(table.id, id)); } catch (e) { if (cause(e)?.code === "23503") stop(r, "used elsewhere"); throw e; }
    await audit(tx, ctx, { entity, entityId: id, action: "delete", oldValues: r, reason });
  }
  return live.length;
}
