/** Upload data: files in, records out, with the same rules as the screens, and undo. */
import { describe, it, expect, beforeAll } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import * as s from "@/db/schema";
import { checkUpload, importUpload, listUploads, undoUpload } from "@/domain/upload";
import { matchColumns } from "@/domain/upload/kinds";
import { templateFile } from "@/domain/upload/template";
import { readRowsFile } from "@/lib/read-file";
import { kindDef, kindsFor } from "@/domain/upload/catalog";
import { createInvoice } from "@/domain/ar/invoices";
import { saveItem } from "@/domain/inv/items";
import { saveParty } from "@/domain/parties";
import { canOpen, DEFAULT_RESPONSIBILITIES } from "@/lib/responsibilities";
import { parseTable, readTable } from "@/lib/read-table";
import type { Ctx } from "@/domain/core/context";
import { setup } from "./helpers";

let t: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => { t = await setup(); });
const map = (k: string, text: string) => matchColumns(kindDef(k)!, readTable(text).head);
const check = (k: string, text: string, c: Ctx = t.admin) => checkUpload(c, k, text, map(k, text));
const load = (k: string, text: string, c: Ctx = t.admin) => importUpload(c, k, text, map(k, text), "test.csv");
const party = async (code: string) => (await t.db.select().from(s.parties).where(eq(s.parties.code, code)))[0];

describe("reading files", () => {
  it("handles quotes, line breaks in cells, tabs, semicolons and blank rows", () => {
    expect(parseTable('\uFEFFCode,Name\r\nA,"Smith, ""Joe""\nLtd"\r\n')).toEqual([["Code", "Name"], ["A", 'Smith, "Joe"\nLtd']]);
    expect(parseTable("Code\tName\nA\t5\" pipe, steel")).toEqual([["Code", "Name"], ["A", '5" pipe, steel']]);
    expect(parseTable("Code;Name\nA;x, y")).toEqual([["Code", "Name"], ["A", "x, y"]]);
    expect(readTable("Code,Name\n\n,\nA,B\n").rows).toEqual([{ n: 4, c: ["A", "B"] }]);
  });
  it("recognises the headings of other systems", async () => {
    expect(matchColumns(kindDef("customers")!, ["Customer Name", "Customer Code", "N.T.N", "GST No.", "Mobile"])).toEqual({ code: 1, name: 0, strn: 3, phone: 4 });
    const all = kindsFor(t.admin); expect(all.length).toBeGreaterThan(40);
    for (const { key, def } of all) { const r = await readRowsFile(new Blob([templateFile(def)])); if ("error" in r) throw new Error(r.error); expect(r.sheet, key).toBe(def.label.slice(0, 31)); const { head } = readTable(r.text); expect(matchColumns(def, head), key).toEqual(Object.fromEntries(def.columns.map((c, i) => [c.key, i]))); expect(r.text, key).toContain("EXAMPLE"); expect(def.columns.every((c) => !c.options || c.options.join(",").length <= 255), key).toBe(true); expect(key.length, key).toBeLessThanOrEqual(20); }
  });
});

describe("customers and suppliers", () => {
  it("adds them exactly as the screen would, and tidies the numbers", async () => {
    const text = 'Code,Name,Province,Type,NTN,STRN,CNIC,Tax filer,Credit limit,Payment days\nU1,"Upload One, Ltd",Khyber Pakhtunkhwa,,76543218,3277876999999,,Filer,"Rs 1,250,000",45 days\nU2,Bilal Khan,islamabad,Sole proprietor,,,4210112345671,,,\nEXAMPLE,Karachi Traders,Sindh,,,,,,,';
    expect(await check("customers", text)).toMatchObject({ ready: 2, existing: 0, wrong: 0 });
    expect(await party("U1")).toBeUndefined();
    expect(await load("customers", text, t.accountant)).toMatchObject({ added: 2 });
    expect(await party("U1")).toMatchObject({ legalName: "Upload One, Ltd", isCustomer: true, isVendor: false, province: "kp", registrationType: "company", ntn: "7654321-8", isSalesTaxRegistered: true, atlStatus: "active", creditLimit: "1250000.00", paymentTermsDays: 45 });
    await saveParty(t.accountant, { code: "HAND", legalName: "Bilal Khan", isCustomer: true, isVendor: false, registrationType: "individual", cnic: "42101-1234567-1", province: "ict", isSalesTaxRegistered: false, atlStatus: "unknown", isNonResident: false, onSimulatedInvoiceRegister: false, paymentTermsDays: 30 });
    const strip = ({ id: _i, code: _c, createdAt: _a, ...p }: typeof s.parties.$inferSelect) => p;
    expect(strip(await party("U2"))).toEqual(strip(await party("HAND")));
    const [log] = await t.db.select().from(s.auditLog).where(and(eq(s.auditLog.entity, "party"), eq(s.auditLog.entityId, (await party("U1")).id)));
    expect(log).toMatchObject({ action: "create", reason: "Uploaded from test.csv", userId: t.accountant.userId });
  });

  it("lists every mistake by Excel row and saves nothing", async () => {
    const text = "Code,Name,Province,Type,NTN,STRN,Credit limit,Payment days\nB1,Good One,Sindh,,,,,\n,No Code,Sindh,,,,,\nB3,Bad Province,Karachi,,12,,,\nB4,Bad NTN,Sindh,,12,,,\nB1,Twice,Sindh,,,,,\nB6,Short,Sindh,,,3.27788E+12,,\nB7,Ahmed,Sindh,Individual,,,,\nB8,Money,Sindh,,,,lots,900\nC001,Another Name,Sindh,,,,,\nB10,No Province,,,,,,";
    const r = await check("customers", text), at = (n: number) => r.mistakes.filter((m) => m.row === n).map((m) => m.text).join(" | ");
    expect(r).toMatchObject({ ready: 1, wrong: 9 });
    expect(at(3)).toMatch(/code is blank/); expect(at(4)).toMatch(/Karachi.*NTN format/); expect(at(5)).toMatch(/NTN format/); expect(at(6)).toMatch(/also on row 2/); expect(at(7)).toMatch(/Excel has shortened STRN/);
    expect(at(8)).toMatch(/CNIC or NTN/); expect(at(9)).toMatch(/365.*plain number/); expect(at(10)).toMatch(/already used by Karachi Traders/); expect(at(11)).toMatch(/Province is blank/);
    await expect(load("customers", text)).rejects.toThrow(/nothing was saved/); expect(await party("B1")).toBeUndefined();
  });

  it("leaves those already here alone, and does not turn a customer into a supplier", async () => {
    const [old] = await t.db.select().from(s.parties).where(eq(s.parties.code, "C002")), text = "Code,Name,Province\nc002,ALI HASSAN,Punjab\nN1,New One,Punjab";
    expect(await check("customers", text)).toMatchObject({ ready: 1, existing: 1, wrong: 0 });
    expect(await load("customers", text)).toMatchObject({ added: 1, skipped: 1 }); expect(await party("C002")).toEqual(old);
    await expect(load("customers", text)).rejects.toThrow(/nothing new/i);
    expect((await check("suppliers", "Code,Name,Province\nC002,Ali Hassan,Sindh")).mistakes[0].text).toMatch(/already here as a customer/);
  });

  it("reads the withholding type of suppliers, and mentions what to look at", async () => {
    const r = await check("suppliers", "Code,Name,Province,NTN,WHT\nS1,One,Sindh,2223334-5,WHT_GOODS\nS2,Two,Sindh,,Services (general)\nS3,Three,Foreign,,\n"); expect(r).toMatchObject({ ready: 3, wrong: 0 });
    expect(r.warnings.join(" ")).toMatch(/S1 and V001/); expect(r.warnings.join(" ")).toMatch(/1 of them has no withholding type/);
    expect((await check("suppliers", "Code,Name,Province,WHT\nS1,One,Sindh,Magic")).mistakes[0].text).toMatch(/WHT_GOODS/);
  });
});

describe("items and accounts", () => {
  it("applies the item rules, the same as the item screen", async () => {
    const text = "Item Code,Description,Type,Selling price,Sales account,Keep in stock,Costing,Reorder level\nP-9,Pump nine,Goods,1500.5,4000 Sales,Yes,FIFO,2\nS-9,Service nine,Service,,,,,";
    await load("items", text, t.accountant);
    await saveItem(t.accountant, { code: "HAND-9", name: "Pump nine", kind: "goods", taxCategory: "standard", defaultPrice: "1500.5", revenueAccountId: (await t.account("4000")).id, stocked: true, inventoryAccountId: (await t.account("1330")).id, costing: "fifo", reorderLevel: "2" });
    const strip = ({ id: _i, code: _c, ...p }: typeof s.items.$inferSelect) => p; expect(strip(await t.item("P-9"))).toEqual(strip(await t.item("HAND-9")));
    const r = await check("items", "Code,Name,Goods or service,Sales tax,Keep in stock,Sales account,Stock account\nX1,Bad,Service,,Yes,,\nX2,Bad,Goods,Retail price,,,\nX3,Bad,Goods,,,9999,\nX4,Bad,Goods,,Yes,,1510\nX5,Bad,Goods,,,1100,");
    expect(r.wrong).toBe(5); const all = r.mistakes.map((m) => m.text).join(" | "); expect(all).toMatch(/Only goods/); expect(all).toMatch(/printed retail price/); expect(all).toMatch(/9999 is not in the chart/); expect(all).toMatch(/Choose a stock account/); expect(all).toMatch(/revenue account/);
  });

  it("places new accounts by their number, and refuses numbers the reports would misread", async () => {
    await load("accounts", "Account No,Account Title,Nature\n1035,HBL current account,\n1355,Extra stock,\n16105,Accumulated depreciation press,\n6215,Courier,Dr");
    expect(await t.account("1035")).toMatchObject({ class: "asset", category: "Cash and bank", normalBalance: "dr", isControl: false }); expect(await t.account("1355")).toMatchObject({ category: "Inventory", normalBalance: "dr" });
    expect(await t.account("16105")).toMatchObject({ category: "Accumulated depreciation and amortization", normalBalance: "cr" }); expect((await t.account("6215")).class).toBe("operating_expense");
    const r = await check("accounts", "Code,Name,Category\n9100,System one,\nA-100,Letters,\n1036,Wrong group,Staff costs\n1010,Something else,\n1020,Petty cash,"); expect(r).toMatchObject({ wrong: 4, existing: 1 });
    await expect(check("accounts", "Code,Name\n1037,x y", t.accountant)).rejects.toThrow(/not allowed/);
  });
});

describe("undo", () => {
  it("takes back everything one upload added, once", async () => {
    const { id } = await load("customers", "Code,Name,Province\nZ1,Zed One,Sindh\nZ2,Zed Two,Sindh");
    await expect(undoUpload(t.approver, id)).rejects.toThrow(/not allowed/);
    expect(await undoUpload(t.accountant, id)).toBe(2); expect(await party("Z1")).toBeUndefined();
    await expect(undoUpload(t.admin, id)).rejects.toThrow(/already been undone/);
    expect((await listUploads(t.admin)).find((u) => u.id === id)).toMatchObject({ added: 2, canUndo: false });
  });

  it("refuses, and removes nothing, once a record is used on a document or in a template", async () => {
    const { id } = await load("customers", "Code,Name,Province\nY1,Why One,Sindh\nY2,Why Two,Sindh");
    await createInvoice(t.accountant, { customerId: (await party("Y2")).id, invoiceDate: "2026-12-10", lines: [{ itemId: (await t.item("PUMP-01")).id, description: "Pump", quantity: 1, unitPrice: 10 }] });
    await expect(undoUpload(t.admin, id)).rejects.toThrow(/Y2 is already used/); expect(await party("Y1")).toBeTruthy();
    const acc = await load("accounts", "Code,Name\n6216,Parking"), line = (accountId: number, debit: string, credit: string) => ({ accountId, debit, credit, description: null, locationId: null, departmentId: null });
    await t.db.insert(s.recurringJournals).values({ companyId: t.company.id, name: "Parking", description: "Parking", frequency: "monthly", nextRunOn: "2027-01-01", createdBy: t.admin.userId, lines: [line((await t.account("6216")).id, "10", "0"), line((await t.account("1020")).id, "0", "10")] });
    await expect(undoUpload(t.admin, acc.id)).rejects.toThrow(/recurring journal/);
  });
});

it("loads 5,000 rows, refuses more, and is open only to those who may use it", async () => {
  const rows = (n: number) => `Code,Name,Province\n${Array.from({ length: n }, (_, i) => `BIG${i},Big customer ${i},Sindh`).join("\n")}`;
  await expect(check("customers", rows(5001))).rejects.toThrow(/up to 5,000/);
  const started = Date.now(), { id, added } = await load("customers", rows(5000)); expect(added).toBe(5000); console.log(`5,000 rows in ${Date.now() - started} ms`);
  expect(await undoUpload(t.admin, id)).toBe(5000);
  expect(await t.db.select().from(s.parties).where(inArray(s.parties.code, ["BIG0", "BIG4999"]))).toHaveLength(0);
  for (const [role, ok] of [["admin", true], ["accountant", true], ["approver", false], ["viewer", false]] as const) expect(canOpen("/setup/upload", DEFAULT_RESPONSIBILITIES[role], role), role).toBe(ok);
});
