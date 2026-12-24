/** Asset events, the accounting hub, audits, registers, treasury, approvals, the API and who may open the new screens. */
import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import * as s from "@/db/schema";
import * as ev from "@/domain/fa/events";
import { addAsset, assetRegister, listCategories, retireAsset, runDepreciation, saveCategory } from "@/domain/fa/assets";
import * as hub from "@/domain/gl/hub";
import * as po from "@/domain/ap/purchase-orders";
import * as aud from "@/domain/audits";
import * as reg from "@/domain/registers";
import * as cash from "@/domain/cm/treasury";
import * as wf from "@/domain/workflow";
import * as api from "@/domain/api";
import { alerts } from "@/domain/alerts";
import { createBill, postBill } from "@/domain/ap/bills";
import { approvePayment, createPayment, postPayment } from "@/domain/ap/payments";
import { approveJournal, createJournal, submitJournal } from "@/domain/gl/journals";
import { reconciliations } from "@/domain/close";
import { trialBalance } from "@/domain/reports";
import { RESPONSIBILITIES, canOpen } from "@/lib/responsibilities";
import { csvText } from "@/lib/csv";
import { journalByAccount, poster, setup } from "./helpers";

let t: Awaited<ReturnType<typeof setup>>, post: ReturnType<typeof poster>;
const bal = async (code: string, asOf = "2027-06-30") => (await trialBalance(t.accountant, "2026-07-01", asOf)).lines.find((l) => l.code === code)?.closing ?? "0.00";
const id = async (code: string) => (await t.account(code)).id;
beforeAll(async () => { t = await setup(); post = poster(t); });

describe("Asset events", () => {
  let a: number, b: number, u: number; const cats: Record<string, number> = {}, asset = async (x: number) => (await t.db.select().from(s.fixedAssets).where(eq(s.fixedAssets.id, x)))[0], run = async (m: string) => runDepreciation(t.accountant, (await t.period(m)).id), nbv = async (x: number) => { const r = await asset(x); return (Number(r.cost) - Number(r.accumulatedDepr)).toFixed(2); };
  beforeAll(async () => {
    const off = await id("1570"); await saveCategory(t.admin, { code: "PRESS", name: "Presses", assetAccountId: await id("1520"), accumAccountId: await id("1610"), expenseAccountId: await id("6400"), method: "units" }); for (const c of await listCategories(t.accountant)) cats[c.code] = c.id;
    const add = async (description: string, code: string, cost: string, extra = {}) => (await addAsset(t.accountant, { description, categoryId: cats[code], inServiceDate: "2026-07-01", cost, offsetAccountId: off, ...extra }))!;
    a = await add("Tower", "OFFICE", "120000"); b = await add("Desks", "OFFICE", "60000"); u = await add("Press", "PRESS", "100000", { unitsTotal: "1000" }); await ev.recordUsage(t.accountant, u, (await t.period("2026-08")).id, "50"); await run("2026-09");
  });
  it("depreciates by use", async () => { expect((await asset(u)).accumulatedDepr).toBe("5000.00"); expect(await nbv(a)).toBe("114000.00"); await expect(ev.recordUsage(t.accountant, u, (await t.period("2026-09")).id, "5")).rejects.toThrow(/already been charged/); });
  it("revaluation goes to surplus, impairment uses the surplus first, and restoring stops at the loss", async () => {
    await expect(ev.revalue(t.accountant, a, { date: "2026-12-31", newValue: "1", reason: "x" })).rejects.toThrow(/Run depreciation/);
    let j = await ev.revalue(t.accountant, a, { date: "2026-09-30", newValue: "171000", reason: "Valuer" }); expect(await journalByAccount(t.db, j)).toEqual({ "1540": "57000.00", "3080": "-57000.00" }); await run("2026-10"); expect(await nbv(a)).toBe("168000.00"); // 171,000 over the 57 months left
    expect((await assetRegister(t.accountant, "2026-12-31")).lines.find((l) => l.a.id === a)!.tax).toMatchObject({ wdvOpening: "120000.00", wdvClosing: "102000.00" }); // tax still sees the price paid
    j = await ev.impair(t.accountant, a, { date: "2026-10-31", newValue: "100000", reason: "Flood" }); expect(await journalByAccount(t.db, j)).toEqual({ "1630": "-68000.00", "3080": "57000.00", "6420": "11000.00" }); await run("2026-11"); expect(await nbv(a)).toBe("98214.29"); // 100,000 / 56
    await expect(ev.restoreImpairment(t.accountant, a, { date: "2026-11-30", newValue: "109214.30", reason: "Repaired" })).rejects.toThrow(/11000.00/);
    j = await ev.restoreImpairment(t.accountant, a, { date: "2026-11-30", newValue: "105000", reason: "Repaired" }); expect(await journalByAccount(t.db, j)).toEqual({ "1630": "6785.71", "6420": "-6785.71" });
  });
  it("moves, reclassifies, splits and sells part, and the register still equals the ledger", async () => {
    const lhe = (await t.db.select().from(s.locations).where(eq(s.locations.code, "LHE")))[0].id; await ev.transfer(t.accountant, b, { date: "2026-11-30", locationId: lhe, custodian: "Omar", reason: "New branch" }); expect((await asset(b)).locationId).toBe(lhe); await expect(ev.transfer(t.accountant, b, { date: "2026-11-30", locationId: lhe, custodian: "Omar", reason: "Again" })).rejects.toThrow(/Nothing/);
    await ev.reclassify(t.accountant, b, { date: "2026-11-30", categoryId: cats.FURNITURE, reason: "Wrong class" }); expect([await bal("1530"), await bal("1620")]).toEqual(["60000.00", "-5000.00"]); await expect(ev.reclassify(t.accountant, b, { date: "2026-11-30", categoryId: cats.LAND, reason: "x" })).rejects.toThrow(/depreciates/);
    const n = await ev.split(t.accountant, b, { date: "2026-11-30", cost: "15000", description: "Ten desks" }); expect([await nbv(b), await nbv(n)]).toEqual(["41250.00", "13750.00"]); await expect(ev.split(t.accountant, a, { date: "2026-11-30", cost: "1", description: "x" })).rejects.toThrow(/revalued or impaired/);
    await run("2026-12"); await retireAsset(t.accountant, n, { date: "2026-12-31", proceeds: "14000", bankAccountId: t.bank.id, reason: "Sold to staff" });
    const m = await ev.movements(t.accountant, "2026-07-01", "2026-12-31"); for (const r of m) expect((Number(r.opening) + Number(r.additions) + Number(r.changes) - Number(r.disposals)).toFixed(2), r.name).toBe(r.closing);
    for (const [name, gl, dep] of [["Office equipment", "1540", "1630"], ["Furniture and fixtures", "1530", "1620"], ["Presses", "1520", "1610"]]) { const r = m.find((x) => x.name === name)!; expect(r.closing, name).toBe(await bal(gl)); expect(`-${r.deprClosing}`, name).toBe(await bal(dep)); }
    for (const r of (await reconciliations(t.accountant, (await t.period("2026-12")).id)).rows) expect(r.difference ?? "0.00", r.area).toBe("0.00");
  });
  it("disposing of a revalued asset leaves no surplus or impairment tracking behind in the register", async () => { await run("2027-01"); await retireAsset(t.accountant, a, { date: "2027-01-31", proceeds: "0", reason: "Scrapped after fire" }); expect([await bal("1540"), await bal("1630"), await bal("3080")]).toEqual(["0.00", "0.00", "0.00"]); });
});

describe("Accounting hub", () => {
  it("posts each event once, keeps problems, and reverses signs for refunds", async () => {
    const lines = [{ side: "debit" as const, account: "1050", field: "total" }, { side: "credit" as const, account: "4060", field: "total", percent: "80" }, { side: "credit" as const, account: "7040", field: "total", percent: "20" }]; await expect(hub.saveHubRule(t.accountant, { eventType: "x1", description: "x", lines: [lines[0], { side: "credit", account: "1100", field: "total" }] })).rejects.toThrow(/its own module/);
    await hub.saveHubRule(t.accountant, { eventType: "Shop Sale", description: "Shop sales", lines }); const e = (reference: string, total: string, type = "shop_sale") => ({ type, reference, date: "2026-11-10", data: { total } });
    expect(await hub.receiveEvents(t.accountant, "till", [e("S-1", "1,000"), e("S-2", "-200"), e("S-3", "abc"), e("S-4", "5", "unknown")])).toEqual({ received: 4, duplicates: 0, posted: 2, errors: 2 }); expect(await hub.receiveEvents(t.accountant, "till", [e("S-1", "1000")])).toMatchObject({ received: 0, duplicates: 1, posted: 0 }); expect([await bal("1050"), await bal("4060")]).toEqual(["800.00", "-640.00"]);
    const bad = await hub.listEvents(t.accountant, "error"); expect(bad.rows).toHaveLength(2); for (const x of bad.rows) await hub.ignoreEvent(t.accountant, x.e.id, "Not real"); expect(await hub.processEvents(t.accountant)).toEqual({ posted: 0, errors: 0 });
    expect(hub.parseEvents("Type,Reference,Date,Total\nshop_sale,S-9,2026-11-11,\"1,250\"")).toEqual([{ type: "shop_sale", reference: "S-9", date: "2026-11-11", data: { total: "1,250" } }]);
  });
});

describe("Audits and registers", () => {
  it("an audit closes only when requests are answered, and findings stay open for follow-up", async () => {
    const a = await aud.createAudit(t.approver, { title: "Cash audit", kind: "internal", scope: "Cash", leadAuditor: "Bilal", fromDate: "2026-07-01", toDate: "2026-12-31" }); const q = await aud.addItem(t.approver, a, { kind: "request", title: "Bank letters" }), f = await aud.addItem(t.approver, a, { kind: "finding", title: "No surprise counts", risk: "high" });
    await expect(aud.finishItem(t.approver, q, true, "2027-01-05")).rejects.toThrow(/response/); await expect(aud.closeAudit(t.approver, a, "Fine", "2027-01-06")).rejects.toThrow(/Still open/); await expect(aud.createAudit(t.accountant, {} as never)).rejects.toThrow(/not allowed/);
    await aud.respond(t.accountant, q, { response: "Attached" }); await aud.finishItem(t.approver, q, true, "2027-01-05"); await expect(aud.respond(t.accountant, f, { response: "Agreed", action: "Count monthly" })).rejects.toThrow(/when/); await aud.respond(t.accountant, f, { response: "Agreed", action: "Count monthly", actionDue: "2027-02-01" });
    await aud.closeAudit(t.approver, a, "One finding", "2027-01-06"); expect(await aud.openFindings(t.approver)).toHaveLength(1); expect((await aud.listAudits(t.approver))[0]).toMatchObject({ findings: 1, open: 1 }); await aud.followUp(t.approver, f, "2027-02-01"); expect(await aud.openFindings(t.approver)).toHaveLength(0);
  });
  it("checks every field, repeats obligations, reminds, and needs a second person where money is at risk", async () => {
    const c = { title: "File sales tax return", dueDate: "2027-01-31", status: "pending", data: { authority: "FBR", repeat: "Monthly" } }; await expect(reg.saveRecord(t.accountant, "compliance", { ...c, data: { authority: "NASA" } })).rejects.toThrow(/from the list/); await expect(reg.saveRecord(t.accountant, "constructor", c)).rejects.toThrow(/not found/);
    const x = (await reg.saveRecord(t.accountant, "compliance", c))!; expect((await alerts(t.accountant, "2027-01-20")).some((z) => z.href === "/registers/compliance" && z.text.includes("due on 2027-01-31"))).toBe(true); await reg.saveRecord(t.accountant, "compliance", { ...c, status: "filed" }, x); expect((await reg.listRecords(t.accountant, "compliance", "pending")).map((r) => r.r.dueDate)).toEqual(["2027-02-28"]);
    const v = await t.party("V001"), iban = { title: v.legalName, status: "active", data: { supplier: String(v.id), bankName: "SCB", iban: "PK36 SCBL 0000 0011 2345 6702", verified: "Called" } }; await expect(reg.saveRecord(t.accountant, "supplier-banks", { ...iban, data: { ...iban.data, iban: "PK37SCBL0000001123456702" } })).rejects.toThrow(/IBAN/);
    const b = (await reg.saveRecord(t.accountant, "supplier-banks", iban))!; expect(await reg.supplierBank(t.accountant, v.id)).toBeNull(); await expect(reg.approveRecord({ ...t.accountant, role: "approver" }, b)).rejects.toThrow(/someone else/); await reg.approveRecord(t.approver, b); expect((await reg.supplierBank(t.accountant, v.id))!.data.iban).toBe("PK36SCBL0000001123456702"); await reg.saveRecord(t.accountant, "supplier-banks", iban, b); expect(await reg.supplierBank(t.accountant, v.id)).toBeNull(); await reg.approveRecord(t.approver, b);
    const k = (await reg.saveRecord(t.accountant, "covenants", { title: "Liquidity", status: "active", data: { lender: "Meezan", ratio: "Current ratio", rule: "At least", limit: "1000000" } }))!, rows = (await reg.listRecords(t.accountant, "covenants")).map((r) => r.r); expect((await reg.derived(t.accountant, "covenants", rows, "2026-07-01", "2026-12-31"))!.of.get(k)).toBeDefined();
  });
  it("every register field has a kind the form can show", () => { for (const [k, r] of Object.entries(reg.REGISTERS)) { expect(r.done.every((d) => r.statuses.includes(d)), k).toBe(true); expect(new Set(r.fields.map((f) => f.key)).size, k).toBe(r.fields.length); for (const f of r.fields) if (f.type === "select") expect(f.options!.length, `${k}.${f.key}`).toBeGreaterThan(1); } });
});

describe("Treasury and approvals", () => {
  it("a cash count posts the shortage with its reason", async () => {
    await post("2026-12-01", [["1020", 50000], ["1030", -50000]]); const petty = (await cash.cashAccounts(t.accountant)).find((b) => b.code === "1020")!.b, i = { bankAccountId: petty.id, date: "2026-12-05", counted: "49500", countedBy: "Sana" }; await expect(cash.countCash(t.accountant, i)).rejects.toThrow(/-500.00/); await cash.countCash(t.accountant, { ...i, explanation: "Receipt lost" }); expect([await bal("1020"), await bal("6340")]).toEqual(["49500.00", "500.00"]); await cash.countCash(t.accountant, i); expect((await cash.listCounts(t.accountant)).map((c) => c.r.status)).toEqual(["agreed", "difference"]);
  });
  it("the bank file holds only suppliers whose bank details were approved", async () => {
    for (const [code, no] of [["V001", "B1"], ["V005", "B2"]]) { const v = (await t.party(code)).id, b = (await createBill(t.accountant, { vendorId: v, billDate: "2026-12-02", supplierInvoiceNo: no, lines: [{ itemId: (await t.item("SRV-LOG")).id, description: "x", quantity: 1, unitPrice: 1000 }] }))!; await postBill(t.accountant, b); const [bill] = await t.db.select().from(s.apBills).where(eq(s.apBills.id, b)); const p = (await createPayment(t.accountant, { vendorId: v, paymentDate: "2026-12-10", bankAccountId: t.bank.id, allocations: [{ billId: b, amount: bill.total }] }))!; await approvePayment(t.approver, p.id); await postPayment(t.approver, p.id); }
    const f = await cash.bankFile(t.accountant, t.bank.id, "2026-12-01", "2026-12-31"); expect(f.ready).toHaveLength(1); expect(f.ready[0].iban).toBe("PK36SCBL0000001123456702"); expect(f.missing).toHaveLength(1); expect((await cash.chequeRegister(t.accountant, "2026-12-01", "2026-12-31")).filter((c) => c.way === "Paid").map((c) => c.state)).toEqual(["not yet at the bank", "not yet at the bank"]);
    expect(csvText([{ a: "=1+1", b: "ok, then" }])).not.toMatch(/(^|,|")=/);
  });
  it("large journals need two different signatures, and a person's limit is enforced", async () => {
    await wf.saveRule(t.admin, { document: "journal", kind: "level", level: 1, amount: "0" }); await wf.saveRule(t.admin, { document: "journal", kind: "level", level: 2, amount: "100000", userId: t.admin.userId, slaDays: 2 }); await expect(wf.saveRule(t.accountant, { document: "journal", kind: "level", amount: "0" })).rejects.toThrow(/not allowed/);
    const mk = async (amount: string) => { const j = (await createJournal(t.accountant, { journalDate: "2026-12-15", description: "Year-end bonus", lines: [{ accountId: await id("6040"), debit: amount }, { accountId: await id("1030"), credit: amount }] }))!; await submitJournal(t.accountant, j.id); return j.id; }, status = async (j: number) => (await t.db.select().from(s.journals).where(eq(s.journals.id, j)))[0].status;
    const big = await mk("150000"), small = await mk("5000"); await approveJournal(t.approver, small); expect(await status(small)).toBe("approved"); await approveJournal(t.approver, big); expect(await status(big)).toBe("pending_approval"); await expect(approveJournal(t.approver, big)).rejects.toThrow(/already signed/); expect((await wf.waitingList(t.approver, "2026-12-23")).find((w) => w.id === big && w.document === "journal")).toMatchObject({ amount: "150000.00", signature: "2 of 2", next: "Areeba Admin" }); await approveJournal(t.admin, big); expect(await status(big)).toBe("approved");
    await wf.saveRule(t.admin, { document: "journal", kind: "limit", amount: "1000", userId: t.approver.userId }); const j = await mk("2000"); await expect(approveJournal(t.approver, j)).rejects.toThrow(/above your approval limit/);
  });
});

describe("Access for other systems", () => {
  const may = (p: string, r: string[], role: string) => canOpen(p, r, role), call = (key: string | null, resource: string, o: { method?: string; query?: string; body?: unknown; now?: Date } = {}) => api.handle(t.db, { method: o.method ?? "GET", resource, query: new URLSearchParams(o.query), authorization: key && `Bearer ${key}`, body: async () => o.body }, may, o.now);
  it("needs a live key, gives named columns only, and writes only when allowed", async () => {
    await expect(api.createKey(t.accountant, { name: "x", canWrite: true }, "2026-12-23")).rejects.toThrow(/not allowed/); const read = await api.createKey(t.admin, { name: "Dashboard", canWrite: false }, "2026-12-23"), write = await api.createKey(t.admin, { name: "Shop", canWrite: true }, "2026-12-23");
    expect((await call(null, "accounts")).status).toBe(401); expect((await call("asani_" + "x".repeat(40), "accounts")).status).toBe(401); expect((await t.db.select().from(s.apiKeys)).some((k) => JSON.stringify(k).includes(read))).toBe(false);
    for (const r of ["accounts", "parties", "invoices", "bills"]) { const x = await call(read, r); expect(x.status, r).toBe(200); expect(JSON.stringify(x.body)).not.toMatch(/companyId|cnic|iban/i); } expect((await call(read, "trial-balance", { query: "from=2026-07-01&to=2026-12-31" })).body).toMatchObject({ balanced: true }); expect((await call(read, "trial-balance")).status).toBe(400); expect((await call(read, "constructor")).status).toBe(404);
    const events = { events: [{ type: "shop_sale", reference: "API-1", date: "2026-12-10", data: { total: 100 } }] }; expect((await call(read, "events", { method: "POST", body: events })).status).toBe(403); expect((await call(write, "events", { method: "POST", body: events })).body).toMatchObject({ posted: 1 }); expect((await call(write, "events", { method: "POST", body: events })).body).toMatchObject({ duplicates: 1, posted: 0 }); expect((await call(write, "accounts", { method: "DELETE" })).status).toBe(405);
  });
  it("stops at the rate limit, after revoking, after expiry and when the owner loses access", async () => {
    const key = await api.createKey(t.admin, { name: "Busy", canWrite: false, expiresOn: "2027-01-31" }, "2026-12-23"), now = new Date("2026-12-24T10:00:00Z"); for (let i = 0; i < api.PER_MINUTE; i++) await call(key, "nothing", { now }); expect((await call(key, "accounts", { now })).status).toBe(429); expect((await call(key, "accounts", { now: new Date("2026-12-24T10:02:00Z") })).status).toBe(200); expect((await call(key, "accounts", { now: new Date("2027-02-01T10:00:00Z") })).status).toBe(401);
    await t.db.delete(s.userResponsibilities).where(eq(s.userResponsibilities.userId, t.admin.userId)); expect((await call(key, "accounts", { now: new Date("2026-12-24T10:05:00Z") })).status).toBe(403); const [k] = (await api.listKeys(t.admin)).filter((x) => x.name === "Busy"); await api.revokeKey(t.admin, k.id); expect((await call(key, "accounts", { now: new Date("2026-12-24T10:09:00Z") })).status).toBe(401);
  });
});

describe("Goods received", () => {
  it("shows the value of every line on a receipt", async () => {
    const line = async (price: string) => ({ itemId: (await t.item("SRV-LOG")).id, description: "Trip", quantity: "2", unitPrice: price }), o = (await po.savePurchaseOrder(t.accountant, { vendorId: (await t.party("V001")).id, orderDate: "2026-12-02", lines: [await line("100"), await line("50")] }))!;
    await po.submitPurchaseOrder(t.accountant, o); await po.decidePurchaseOrder(t.approver, o, true); const g = (await po.getPurchaseOrder(t.accountant, o))!; await po.receiveGoods(t.accountant, o, { date: "2026-12-03", quantities: Object.fromEntries(g.lines.map((l) => [l.l.id, "2"])) }); expect(Number((await po.getPurchaseOrder(t.accountant, o))!.receipts[0].value)).toBe(300);
  });
});

describe("Who may open the new screens", () => {
  it("follows the menus", () => {
    expect(canOpen("/projects/5", ["PRJ_MGR"], "accountant")).toBe(true); expect(canOpen("/projects/5", ["AR_MGR"], "accountant")).toBe(false); expect(canOpen("/registers/supplier-banks", ["AR_MGR"], "accountant")).toBe(false); expect(canOpen("/registers/supplier-banks/export", ["AP_MGR"], "accountant")).toBe(true); expect(canOpen("/registers/nonsense", RESPONSIBILITIES.map((r) => r.code), "admin")).toBe(false);
    expect(canOpen("/ap/payments/bank-file/export", ["AR_MGR"], "accountant")).toBe(false); expect(canOpen("/setup/api", RESPONSIBILITIES.map((r) => r.code), "accountant")).toBe(false); expect(canOpen("/setup/api", RESPONSIBILITIES.map((r) => r.code), "admin")).toBe(true); expect(canOpen("/group/3/export", ["GL_SUPER"], "viewer")).toBe(false);
    for (const k of Object.keys(reg.REGISTERS)) expect(canOpen(`/registers/${k}`, RESPONSIBILITIES.map((r) => r.code), "admin"), k).toBe(true);
  });
});