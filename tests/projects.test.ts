/** Projects, joint ventures, revenue contracts, customer advances, recurring invoices and production. Figures are worked out by hand. */
import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import * as s from "@/db/schema";
import * as pr from "@/domain/projects";
import * as jv from "@/domain/joint-ventures";
import * as con from "@/domain/ar/contracts";
import * as adv from "@/domain/ar/advances";
import * as rec from "@/domain/ar/recurring";
import * as mfg from "@/domain/inv/manufacturing";
import { profitBy } from "@/domain/cost";
import { createReceipt } from "@/domain/ar/receipts";
import { createInvoice, postInvoice } from "@/domain/ar/invoices";
import { createBill, postBill } from "@/domain/ap/bills";
import { approvePayment, createPayment, postPayment, reversePayment } from "@/domain/ap/payments";
import { saveItem } from "@/domain/inv/items";
import { onHand } from "@/domain/inv/stock";
import { trialBalance } from "@/domain/reports";
import { listCategories } from "@/domain/fa/assets";
import { reconciliations } from "@/domain/close";
import { journalByAccount, poster, setup } from "./helpers";

let t: Awaited<ReturnType<typeof setup>>, post: ReturnType<typeof poster>, c1: number, v1: number, khi: number;
const id = async (code: string) => (await t.account(code)).id;
const bal = async (code: string, asOf = "2027-06-30") => (await trialBalance(t.accountant, "2026-07-01", asOf)).lines.find((l) => l.code === code)?.closing ?? "0.00";
const paid = async (inv: number) => (await t.db.select().from(s.arInvoices).where(eq(s.arInvoices.id, inv)))[0].amountPaid;
beforeAll(async () => { t = await setup(); post = poster(t); c1 = (await t.party("C001")).id; v1 = (await t.party("V001")).id; khi = (await t.db.select().from(s.locations).where(eq(s.locations.code, "KHI")))[0].id; });

describe("Projects", () => {
  let p: number, task: number;
  it("reports budget, progress, billing and forecast from the ledger", async () => {
    p = (await pr.saveProject(t.accountant, { code: "p1", name: "Clinic system", customerId: c1, startDate: "2026-07-01", contractValue: "1000000", forecastCost: "600000" }))!;
    await pr.saveProjectBudget(t.accountant, p, [{ accountId: await id("6260"), amount: "600000" }]);
    await post("2026-08-10", [["6260", 150000], ["1030", -150000]], { projectId: p });
    task = (await pr.saveTask(t.accountant, p, { name: "Design signed off", billAmount: "300000", progress: "100" }))!;
    const inv = (await pr.billMilestone(t.accountant, task, "2026-08-20"))!; const j = (await postInvoice(t.accountant, inv))!;
    expect(await journalByAccount(t.db, j.journalId)).toMatchObject({ "4010": "-300000.00" });
    const r = await pr.projectReport(t.accountant, p, "2026-08-31");
    expect(r).toMatchObject({ revenue: "300000.00", cost: "150000.00", profit: "150000.00", complete: "25.0", earned: "250000.00", billed: "300000.00", workInProgress: "-50000.00", costToGo: "450000.00", forecastProfit: "400000.00" });
    expect(r.lines.find((l) => l.code === "6260")).toMatchObject({ actual: "150000.00", budget: "600000.00", variance: "450000.00" });
    expect((await pr.listProjects(t.accountant, "2026-08-31"))[0]).toMatchObject({ revenue: "300000.00", cost: "150000.00", profit: "150000.00", margin: "50.0" });
    expect((await profitBy(t.accountant, "project", "2026-08-01", "2026-08-31"))[0]).toMatchObject({ sales: "300000.00", other: "150000.00", profit: "150000.00" });
    await expect(pr.billMilestone(t.accountant, task, "2026-08-21")).rejects.toThrow(/already been billed/);
  });
  it("time needs a second person and cannot pass 24 hours in a day", async () => {
    const e = { projectId: p, workDate: "2026-08-12", person: "Hina", hours: "8", costRate: "500", billable: true };
    const a = (await pr.enterTime(t.accountant, e))!; await expect(pr.enterTime(t.accountant, { ...e, person: "hina", hours: "17" })).rejects.toThrow(/24 hours/);
    await expect(pr.decideTime(t.accountant, a, true)).rejects.toThrow(/not allowed/); await expect(pr.decideTime({ ...t.accountant, role: "approver" }, a, true)).rejects.toThrow(/someone else/);
    await pr.decideTime(t.approver, a, true); expect(await pr.projectReport(t.accountant, p, "2026-08-31")).toMatchObject({ hours: "8.00", billableHours: "8.00", timeCost: "4000.00" });
  });
  it("capital work becomes an asset, then the project closes and takes no more postings", async () => {
    await post("2026-09-01", [["1570", 500000], ["1030", -500000]], { projectId: p });
    await expect(pr.setProjectClosed(t.approver, p, true, "2026-09-30")).rejects.toThrow(/Capital work/);
    const office = (await listCategories(t.accountant)).find((x) => x.code === "OFFICE")!; const a = await pr.capitalise(t.accountant, p, { categoryId: office.id, date: "2026-09-15", description: "Server room" });
    expect((await t.db.select().from(s.fixedAssets).where(eq(s.fixedAssets.id, a)))[0].cost).toBe("500000.00"); expect(await bal("1570")).toBe("0.00");
    await expect(pr.setProjectClosed(t.accountant, p, true, "2026-09-30")).rejects.toThrow(/not allowed/); await pr.setProjectClosed(t.approver, p, true, "2026-09-30");
    await expect(post("2026-10-01", [["6260", 10], ["1030", -10]], { projectId: p })).rejects.toThrow(/closed/i);
  });
});

describe("Joint ventures", () => {
  it("charges partners their share, picks up late costs, credits profit, and settles to zero", async () => {
    const project = (await pr.saveProject(t.accountant, { code: "JVP", name: "Well 7", startDate: "2026-07-01" }))!, partners = [{ partyId: c1, share: "30" }, { partyId: v1, share: "20" }], base = { code: "JV1", name: "Well 7", projectId: project, startDate: "2026-07-01" };
    await expect(jv.saveVenture(t.accountant, { ...base, partners: [{ partyId: c1, share: "100" }] })).rejects.toThrow(/less than 100/);
    const v = await jv.saveVenture(t.accountant, { ...base, partners }); await post("2026-08-05", [["6120", 100000], ["1030", -100000]], { projectId: project });
    await jv.billPartners(t.accountant, v, "2026-08-31"); let g = await jv.getVenture(t.accountant, v, "2026-08-31");
    expect(await journalByAccount(t.db, g.entries[0].journalId!)).toEqual({ "1140": "50000.00", "6120": "-50000.00" }); expect(g.partners.map((x) => [x.partyId, x.balance])).toEqual([[c1, "30000.00"], [v1, "20000.00"]]);
    await expect(jv.billPartners(t.accountant, v, "2026-08-31")).rejects.toThrow(/nothing new/);
    await post("2026-08-20", [["6120", 10000], ["1030", -10000]], { projectId: project }); await post("2026-09-10", [["4010", -80000], ["1030", 80000]], { projectId: project });
    await jv.billPartners(t.accountant, v, "2026-09-30"); g = await jv.getVenture(t.accountant, v, "2026-09-30");
    // 50% of (10,000 cost − 80,000 income) = −35,000, split 3:2
    expect(await journalByAccount(t.db, g.entries[1].journalId!)).toEqual({ "1140": "-35000.00", "6120": "-5000.00", "4010": "40000.00" }); expect(g.partners.map((x) => x.balance)).toEqual(["9000.00", "6000.00"]); expect(g).toMatchObject({ owed: "15000.00", ledger: "15000.00", agrees: true });
    const pay = { date: "2026-10-05", bankAccountId: t.bank.id }; await expect(jv.settlePartner(t.accountant, v, { ...pay, partyId: c1, amount: "9000.01" })).rejects.toThrow(/cannot be more/);
    await jv.settlePartner(t.accountant, v, { ...pay, partyId: c1, amount: "9000" }); await expect(jv.endVenture(t.accountant, v, "2026-10-31")).rejects.toThrow(/Settle every/);
    await jv.settlePartner(t.accountant, v, { ...pay, partyId: v1, amount: "6000" }); await jv.endVenture(t.accountant, v, "2026-10-31"); expect((await jv.listVentures(t.accountant))[0]).toMatchObject({ owed: "0.00", ourShare: "50" });
  });
});

describe("Revenue contracts", () => {
  it("shares the price, recognises over time and by milestone, and catches up when the price changes", async () => {
    const rev = await id("4010"), c = await con.createContract(t.accountant, { name: "Licence and support", customerId: c1, startDate: "2026-07-01", endDate: "2027-06-30", price: "120000", obligations: [
      { description: "Licence", method: "milestone", standalonePrice: "100000", revenueAccountId: rev }, { description: "Support", method: "time", standalonePrice: "50000", revenueAccountId: rev }] });
    let g = await con.getContract(t.accountant, c, "2026-09-30"); expect(g.obligations.map((o) => o.allocated)).toEqual(["80000.00", "40000.00"]);
    await con.setProgress(t.accountant, g.obligations[0].id, "50"); await expect(con.setProgress(t.accountant, g.obligations[1].id, "50")).rejects.toThrow(/automatically/);
    const j = await con.recognise(t.accountant, c, "2026-09-30"); expect(await journalByAccount(t.db, j)).toEqual({ "2030": "50082.19", "4010": "-50082.19" }); // 40,000 + 40,000 × 92/365
    const inv = await con.billContract(t.accountant, c, { date: "2026-09-30", amount: "60000" }), p = (await postInvoice(t.accountant, inv))!; expect(await journalByAccount(t.db, p.journalId)).toMatchObject({ "2030": "-60000.00" });
    g = await con.getContract(t.accountant, c, "2026-09-30"); expect(g).toMatchObject({ billed: "60000.00", recognised: "50082.19", liability: "9917.81", asset: "0.00", toBill: "60000.00", remaining: "69917.81", ready: "0.00" });
    await expect(con.billContract(t.accountant, c, { date: "2026-10-01", amount: "60000.01" })).rejects.toThrow(/still to be billed/); await expect(con.cancelContract(t.accountant, c, "2026-10-01", "Ended")).rejects.toThrow(/9917.81/);
    await con.modifyContract(t.accountant, c, { price: "150000", endDate: "2027-06-30", date: "2026-10-01", reason: "More users" }); const k = await con.recognise(t.accountant, c, "2026-09-30");
    expect(await journalByAccount(t.db, k)).toEqual({ "2030": "12520.55", "4010": "-12520.55" }); // 10,000 + 10,000 × 92/365
    await expect(con.recognise(t.accountant, c, "2026-09-30")).rejects.toThrow(/Nothing more/);
    await con.setProgress(t.accountant, g.obligations[0].id, "100"); await con.recognise(t.accountant, c, "2027-06-30"); g = await con.getContract(t.accountant, c, "2027-06-30"); expect(g.recognised).toBe("150000.00"); expect(g.c.status).toBe("completed"); expect(g.asset).toBe("90000.00");
  });
});

describe("Customer advances, reversals and recurring invoices", () => {
  const invoice = async (price: number, date = "2026-11-01") => { const i = (await createInvoice(t.accountant, { customerId: c1, invoiceDate: date, lines: [{ itemId: (await t.item("PUMP-01")).id, description: "", quantity: 1, unitPrice: price }] }))!; await postInvoice(t.accountant, i); return i; };
  it("applies and refunds money on account, never more than is left", async () => {
    const before = await bal("2030"); await createReceipt(t.accountant, { customerId: c1, receiptDate: "2026-11-01", bankAccountId: t.bank.id, amountReceived: 50000, allocations: [] });
    const [a] = await adv.listAdvances(t.accountant, c1); expect(a.left).toBe("50000.00"); const i = await invoice(100000), use = { invoiceId: i, date: "2026-11-05" };
    await expect(adv.applyAdvance(t.accountant, a.r.id, { ...use, amount: "50000.01" })).rejects.toThrow(/still on account/); await adv.applyAdvance(t.accountant, a.r.id, { ...use, amount: "20000" }); expect(await paid(i)).toBe("20000.00");
    const back = { date: "2026-11-06", bankAccountId: t.bank.id, reason: "Order cut" }; await expect(adv.refundAdvance(t.accountant, a.r.id, { ...back, amount: "30000" })).rejects.toThrow(/not allowed/);
    await expect(adv.refundAdvance(t.approver, a.r.id, { ...back, amount: "30000.01" })).rejects.toThrow(/still on account/); await adv.refundAdvance(t.approver, a.r.id, { ...back, amount: "30000" });
    expect(await adv.listAdvances(t.accountant, c1)).toHaveLength(0); expect(await bal("2030")).toBe(before); await expect(adv.reverseReceipt(t.accountant, a.r.id, "2026-11-07", "Mistake")).rejects.toThrow(/applied or refunded/);
  });
  it("a reversed receipt opens the invoice again and clears its tax", async () => {
    const i = await invoice(100000), tax = await bal("1240"), r = (await createReceipt(t.accountant, { customerId: c1, receiptDate: "2026-11-10", bankAccountId: t.bank.id, amountReceived: 114000, whtDeducted: 4000, certificateNo: "W-9", allocations: [{ invoiceId: i, amount: 118000 }] }))!; expect(await paid(i)).toBe("118000.00");
    const [row] = (await t.db.select().from(s.arReceipts)).filter((x) => x.journalId === r.journalId); await adv.reverseReceipt(t.accountant, row.id, "2026-11-12", "Cheque bounced");
    expect(await paid(i)).toBe("0.00"); expect(await bal("1240")).toBe(tax); await expect(adv.reverseReceipt(t.accountant, row.id, "2026-11-12", "Again")).rejects.toThrow(/has been reversed/);
  });
  it("a reversed supplier payment owes the bill again and clears the tax withheld", async () => {
    const b = (await createBill(t.accountant, { vendorId: v1, billDate: "2026-11-02", supplierInvoiceNo: "RP-1", lines: [{ itemId: (await t.item("SRV-LOG")).id, description: "Freight", quantity: 1, unitPrice: 100000 }] }))!; await postBill(t.accountant, b);
    const p = (await createPayment(t.accountant, { vendorId: v1, paymentDate: "2026-11-15", bankAccountId: t.bank.id, instrumentNo: "CH-5", allocations: [{ billId: b, amount: 115000 }] }))!; await approvePayment(t.approver, p.id); await postPayment(t.approver, p.id); expect(await bal("2160")).toBe("-10000.00");
    await reversePayment(t.approver, p.id, "2026-11-20", "Returned by the bank"); expect(await bal("2160")).toBe("0.00"); expect((await t.db.select().from(s.apBills).where(eq(s.apBills.id, b)))[0].amountPaid).toBe("0.00");
    for (const r of (await reconciliations(t.accountant, (await t.period("2026-11")).id)).rows) expect(r.difference ?? "0.00", r.area).toBe("0.00");
  });
  it("recurring invoices stay on month end and are not made twice", async () => {
    await rec.saveRecurringInvoice(t.accountant, { name: "Office rent", customerId: c1, frequency: "monthly", nextDate: "2026-11-30", endDate: "2027-02-28", lines: [{ description: "Rent", quantity: "1", unitPrice: "50000" }] });
    expect(await rec.runRecurringInvoices(t.accountant, "2027-01-31")).toEqual({ created: 3, problems: [] }); expect((await rec.runRecurringInvoices(t.accountant, "2027-01-31")).created).toBe(0);
    const made = (await t.db.select().from(s.arInvoices)).filter((x) => x.reference === "Office rent"); expect(made.map((x) => x.invoiceDate).sort()).toEqual(["2026-11-30", "2026-12-31", "2027-01-31"]); expect(made.every((x) => x.status === "draft")).toBe(true);
    expect((await rec.runRecurringInvoices(t.accountant, "2027-06-30")).created).toBe(1); expect((await rec.listRecurringInvoices(t.accountant))[0].r.isActive).toBe(false);
  });
});

describe("Production", () => {
  let raw: number, fin: number, bom: number;
  it("standard cost: material 21, labour 50 and overhead 20 a unit", async () => {
    const base = { kind: "goods" as const, taxCategory: "standard" as const, stocked: true }; raw = await saveItem(t.accountant, { ...base, code: "RAW", name: "Steel", inventoryAccountId: await id("1300") }); fin = await saveItem(t.accountant, { ...base, code: "FIN", name: "Bracket", inventoryAccountId: await id("1320") });
    const b = (await createBill(t.accountant, { vendorId: v1, billDate: "2026-12-01", supplierInvoiceNo: "RAW-1", supplierFbrInvoiceNo: "X", locationId: khi, lines: [{ itemId: raw, description: "", quantity: "100", unitPrice: "10" }] }))!; await postBill(t.accountant, b);
    bom = await mfg.saveBom(t.accountant, { itemId: fin, outputQty: "10", labourHours: "5", labourRate: "100", overheadRate: "40", lines: [{ itemId: raw, quantity: "20", scrapPercent: "5", standardCost: "10" }] });
    expect(await mfg.standardCost(t.db, t.company.id, bom)).toMatchObject({ material: "21.0000", labour: "50.0000", overhead: "20.0000", unit: "91.0000" }); await expect(mfg.saveBom(t.accountant, { itemId: raw, outputQty: "1", lines: [{ itemId: fin, quantity: "1" }] })).rejects.toThrow(/itself made/);
  });
  it("good units carry all the cost, and the variances explain actual against standard", async () => {
    const w = await mfg.createWorkOrder(t.accountant, { bomId: bom, locationId: khi, orderDate: "2026-12-02", quantity: "10" }); await mfg.issueMaterials(t.accountant, w, "2026-12-02", [{ itemId: raw, quantity: "22" }]); await mfg.addLabour(t.accountant, w, { date: "2026-12-03", hours: "6", rate: "110" }); expect(await bal("1310")).toBe("1120.00");
    await expect(mfg.receiveOutput(t.accountant, w, { date: "2026-12-04", good: "11" })).rejects.toThrow(/still to be made/); await mfg.receiveOutput(t.accountant, w, { date: "2026-12-04", good: "8", scrapped: "2" });
    const h = await onHand(t.db, t.company.id, fin); expect([h.qty.toString(), h.value.toFixed(2)]).toEqual(["8", "1120.00"]); const g = (await mfg.getWorkOrder(t.accountant, w))!;
    expect(g).toMatchObject({ actual: "1120.00", standard: "910.00", variance: "210.00", wip: "0.00" }); expect(Object.fromEntries(g.variances.map((v) => [v.label, v.amount]))).toEqual({ "Material price": "0.00", "Material usage": "10.00", "Labour rate": "60.00", "Labour efficiency": "100.00", "Overhead efficiency": "40.00" });
    await mfg.completeWorkOrder(t.accountant, w, "2026-12-05"); expect(await bal("5050")).toBe("0.00");
  });
  it("an order abandoned part way sends what is left to variances; the ledger agrees with stock", async () => {
    const w = await mfg.createWorkOrder(t.accountant, { bomId: bom, locationId: khi, orderDate: "2026-12-06", quantity: "10" }); await mfg.issueMaterials(t.accountant, w, "2026-12-06", [{ itemId: raw, quantity: "10" }]); await mfg.completeWorkOrder(t.accountant, w, "2026-12-07");
    expect([await bal("1310"), await bal("5050"), await bal("1300")]).toEqual(["0.00", "100.00", "680.00"]); for (const r of (await reconciliations(t.accountant, (await t.period("2026-12")).id)).rows) expect(r.difference ?? "0.00", r.area).toBe("0.00");
  });
});