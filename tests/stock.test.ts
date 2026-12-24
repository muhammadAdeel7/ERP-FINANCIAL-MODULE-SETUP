/** Stock: every figure is worked out by hand, and after each step the stock records must equal the ledger. */
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray, sql } from "drizzle-orm";
import * as s from "@/db/schema";
import { D } from "@/domain/money";
import { saveItem, type ItemInput } from "@/domain/inv/items";
import * as docs from "@/domain/inv/docs";
import * as rep from "@/domain/inv/reports";
import { onHand } from "@/domain/inv/stock";
import * as po from "@/domain/ap/purchase-orders";
import { cancelBill, createBill, createBillFromPo, createSupplierNote, getBill, postBill, updateDraftBill } from "@/domain/ap/bills";
import { cancelInvoice, createInvoice, postInvoice } from "@/domain/ar/invoices";
import { createJournal } from "@/domain/gl/journals";
import { reconciliations } from "@/domain/close";
import { alerts } from "@/domain/alerts";
import { journalByAccount, setup } from "./helpers";

let t: Awaited<ReturnType<typeof setup>>, khi: number, lhe: number, W: number, F: number, v: number, c: number, n = 0;
const id = async (code: string) => (await t.account(code)).id;
const held = async (item: number, loc?: number) => { const h = await onHand(t.db, t.company.id, item, loc); return `${h.qty.toString()} @ ${h.value.toFixed(2)}`; };
const base: Omit<ItemInput, "code" | "name"> = { kind: "goods", taxCategory: "standard", stocked: true };

beforeAll(async () => {
  t = await setup();
  const l = await t.db.select().from(s.locations); khi = l.find((x) => x.code === "KHI")!.id; lhe = l.find((x) => x.code === "LHE")!.id;
  v = (await t.party("V001")).id; c = (await t.party("C001")).id;
  await t.db.update(s.parties).set({ creditLimit: null }).where(eq(s.parties.id, c));
  const inventoryAccountId = await id("1330");
  W = await saveItem(t.accountant, { ...base, code: "W", name: "Widget", inventoryAccountId, reorderLevel: "3" });
  F = await saveItem(t.accountant, { ...base, code: "F", name: "Filter", inventoryAccountId, costing: "fifo" });
});

afterEach(async () => {
  const [gl] = await t.db.select({ v: sql<string>`coalesce(sum(${s.journalLines.debit} - ${s.journalLines.credit}), 0)` }).from(s.journalLines).innerJoin(s.journals, eq(s.journals.id, s.journalLines.journalId))
    .where(and(inArray(s.journals.status, ["posted", "reversed"]), eq(s.journalLines.accountId, await id("1330"))));
  const [st] = await t.db.select({ v: sql<string>`coalesce(sum(value), 0)` }).from(s.stockMoves);
  expect(D(gl.v).toFixed(2), "ledger equals stock records").toBe(D(st.v).toFixed(2));
  const [ly] = await t.db.select({ q: sql<string>`coalesce(sum(qty_left), 0)`, v: sql<string>`coalesce(sum(value_left), 0)` }).from(s.stockLayers).where(eq(s.stockLayers.itemId, F)), f = await onHand(t.db, t.company.id, F);
  expect([D(ly.q).toString(), D(ly.v).toFixed(2)], "FIFO deliveries equal stock").toEqual([f.qty.toString(), f.value.toFixed(2)]);
});

const buy = async (item: number, qty: string, price: string, date: string, loc = khi) => {
  const b = (await createBill(t.accountant, { vendorId: v, billDate: date, supplierInvoiceNo: `B-${++n}`, supplierFbrInvoiceNo: "X", locationId: loc, lines: [{ itemId: item, description: "", quantity: qty, unitPrice: price }] }))!;
  return { id: b, j: (await postBill(t.accountant, b))! };
};
const sell = async (item: number, qty: string, date: string, extra: Partial<Parameters<typeof createInvoice>[1]> = {}) => {
  const i = (await createInvoice(t.accountant, { customerId: c, invoiceDate: date, locationId: khi, lines: [{ itemId: item, description: "", quantity: qty, unitPrice: "200" }], ...extra }))!;
  return { id: i, j: (await postInvoice(t.accountant, i))! };
};
const entry = async (d: docs.StockDocInput) => { const x = (await docs.createStockDoc(t.accountant, d))!; if (d.kind !== "transfer") await docs.decideStockDoc(t.approver, x, true); return x; };

describe("Average cost", () => {
  let receipt: number, bill: number, sale: number, order: number;
  it("a direct bill brings goods into stock, not into expense", async () => {
    const b = await buy(W, "10", "100", "2026-09-01"); expect(await journalByAccount(t.db, b.j.journalId)).toMatchObject({ "1330": "1000.00" }); expect(await held(W)).toBe("10 @ 1000.00");
  });
  it("a receipt on an order is valued at the order price", async () => {
    order = (await po.savePurchaseOrder(t.accountant, { vendorId: v, orderDate: "2026-09-02", lines: [{ itemId: W, description: "", quantity: "10", unitPrice: "130" }] }))!;
    await po.submitPurchaseOrder(t.accountant, order); await po.decidePurchaseOrder(t.approver, order, true);
    const [l] = (await po.getPurchaseOrder(t.accountant, order))!.lines; expect(l.a.code).toBe("1330");
    await expect(po.receiveGoods(t.accountant, order, { date: "2026-09-05", quantities: { [l.l.id]: "10" } })).rejects.toThrow(/location/);
    receipt = (await po.receiveGoods(t.accountant, order, { date: "2026-09-05", locationId: khi, quantities: { [l.l.id]: "10" } }))!.id;
    expect(await held(W)).toBe("20 @ 2300.00");
  });
  it("a sale posts cost of sales at the average (2,300 / 20 = 115)", async () => {
    const i = await sell(W, "5", "2026-09-10"); sale = i.id;
    expect(await journalByAccount(t.db, i.j.journalId)).toMatchObject({ "5000": "575.00", "1330": "-575.00", "4000": "-1000.00" }); expect(await held(W)).toBe("15 @ 1725.00");
  });
  it("an accepted price difference on the bill corrects the cost of stock", async () => {
    bill = (await createBillFromPo(t.accountant, order, { billDate: "2026-09-11", supplierInvoiceNo: "PO-1", supplierFbrInvoiceNo: "X" }))!;
    const d = (await getBill(t.accountant, bill))!;
    await updateDraftBill(t.accountant, bill, { ...d.bill, docType: "bill", taxOverrides: null, lines: [{ itemId: W, description: "Widget", quantity: "10", unitPrice: "132" }] });
    const j = (await postBill(t.accountant, bill))!; expect(await journalByAccount(t.db, j.journalId)).toMatchObject({ "2040": "1300.00", "1330": "20.00" }); expect(await held(W)).toBe("15 @ 1745.00");
  });
  it("goods returned by a customer come back at the cost they left at, once", async () => {
    const lines = [{ itemId: W, description: "", quantity: "2", unitPrice: "200" }];
    const r = await sell(W, "2", "2026-09-12", { docType: "credit_note", originalInvoiceId: sale }); expect(await journalByAccount(t.db, r.j.journalId)).toMatchObject({ "5000": "-230.00", "1330": "230.00" });
    expect(await held(W)).toBe("17 @ 1975.00");
    const price = await sell(W, "2", "2026-09-12", { docType: "credit_note", originalInvoiceId: sale, goodsMoved: false, lines: [{ ...lines[0], unitPrice: "10" }] }); expect((await journalByAccount(t.db, price.j.journalId))["1330"]).toBeUndefined();
    await expect(sell(W, "4", "2026-09-12", { docType: "credit_note", originalInvoiceId: sale, lines: [{ ...lines[0], quantity: "4", unitPrice: "1" }] })).rejects.toThrow(/cannot come back/);
  });
  it("landed cost adds freight to the goods it brought", async () => {
    const d = await entry({ kind: "landed", docDate: "2026-09-13", reason: "Freight", amount: "100", receiptId: receipt }); const g = (await docs.getStockDoc(t.accountant, d))!;
    expect(await journalByAccount(t.db, g.d.journalId!)).toEqual({ "1330": "100.00", "5040": "-100.00" }); expect(await held(W)).toBe("17 @ 2075.00");
  });
  it("a transfer moves the cost with the goods", async () => {
    await entry({ kind: "transfer", docDate: "2026-09-14", reason: "Branch", locationId: khi, toLocationId: lhe, lines: [{ itemId: W, quantity: "7" }] });
    expect([await held(W, khi), await held(W, lhe), await held(W)]).toEqual(["10 @ 1220.59", "7 @ 854.41", "17 @ 2075.00"]);
  });
  it("stock cannot go below zero, now or on an earlier date", async () => {
    await expect(sell(W, "11", "2026-09-15")).rejects.toThrow(/only 10 can be taken/);
    await buy(W, "5", "100", "2026-09-20"); // 15 held now, but 10 on the 15th
    await expect(sell(W, "11", "2026-09-15")).rejects.toThrow(/only 10 can be taken/);
    expect(await held(W, khi)).toBe("15 @ 1720.59");
  });
  it("cancelling a sale puts the goods back at the same cost", async () => {
    const i = await sell(W, "3", "2026-09-21"); expect(await held(W, khi)).toBe("12 @ 1376.47"); await cancelInvoice(t.accountant, i.id, "Wrong customer"); expect(await held(W, khi)).toBe("15 @ 1720.59");
  });
  it("cancelling a bill takes the goods out at today's average and the difference to variances", async () => {
    const b = await buy(W, "5", "200", "2026-09-22"); expect(await held(W, khi)).toBe("20 @ 2720.59"); await cancelBill(t.accountant, b.id, "Duplicate", "2026-09-22");
    expect(await held(W, khi)).toBe("15 @ 2040.44"); // 2720.59 x 15/20; 319.85 more stays in stock than the 1,000 taken off the ledger
    const [j] = await t.db.select().from(s.journals).where(and(eq(s.journals.source, "stock"), eq(s.journals.sourceDocId, b.id), eq(s.journals.sourceDocType, "ap_bill"))); expect(await journalByAccount(t.db, j.id)).toEqual({ "1330": "319.85", "5050": "-319.85" });
  });
  it("goods sent back to the supplier leave at cost", async () => {
    const b = await buy(W, "5", "100", "2026-09-23"); // 20 @ 2540.44
    const r = (await createBill(t.accountant, { docType: "debit_note", originalBillId: b.id, vendorId: v, billDate: "2026-09-24", supplierInvoiceNo: "DN-1", supplierFbrInvoiceNo: "X", locationId: khi, lines: [{ itemId: W, description: "", quantity: "2", unitPrice: "100" }] }))!;
    const j = (await postBill(t.accountant, r))!; expect(await journalByAccount(t.db, j.journalId)).toMatchObject({ "1330": "-254.04", "5050": "54.04" }); expect(await held(W, khi)).toBe("18 @ 2286.40");
    const p = (await createBill(t.accountant, { docType: "debit_note", originalBillId: b.id, vendorId: v, billDate: "2026-09-24", supplierInvoiceNo: "DN-2", supplierFbrInvoiceNo: "X", locationId: khi, goodsMoved: false, lines: [{ itemId: W, description: "Rebate", quantity: "3", unitPrice: "10" }] }))!;
    await postBill(t.accountant, p); expect(await held(W, khi)).toBe("18 @ 2256.40");
  });
});

describe("First in, first out", () => {
  let first: { id: number };
  it("uses the oldest delivery first", async () => {
    first = await buy(F, "10", "10", "2026-10-01"); await buy(F, "10", "12", "2026-10-02");
    const i = await sell(F, "12", "2026-10-03"); expect(await journalByAccount(t.db, i.j.journalId)).toMatchObject({ "5000": "124.00" }); expect(await held(F)).toBe("8 @ 96.00");
  });
  it("a delivery that has been used cannot be cancelled as it was", async () => { await expect(cancelBill(t.accountant, first.id, "Oops", "2026-10-03")).rejects.toThrow(/only 8 can be taken/); });
  it("freight on a part-sold delivery is split between stock and cost of sales", async () => {
    const b = await buy(F, "10", "20", "2026-10-04"); await sell(F, "12", "2026-10-05"); // 8 @ 12, then 4 @ 20: 6 left of this delivery
    expect(await held(F)).toBe("6 @ 120.00");
    const d = await entry({ kind: "landed", docDate: "2026-10-06", reason: "Customs", amount: "50", billId: b.id });
    expect(await journalByAccount(t.db, (await docs.getStockDoc(t.accountant, d))!.d.journalId!)).toEqual({ "1330": "30.00", "5000": "20.00", "5040": "-50.00" }); expect(await held(F)).toBe("6 @ 150.00");
    await docs.reverseStockDoc(t.approver, d, "2026-10-06", "Wrong shipment"); expect(await held(F)).toBe("6 @ 120.00");
  });
  it("a transfer keeps the age and cost of each delivery", async () => {
    await buy(F, "4", "30", "2026-10-07"); await entry({ kind: "transfer", docDate: "2026-10-08", reason: "Branch", locationId: khi, toLocationId: lhe, lines: [{ itemId: F, quantity: "8" }] });
    expect([await held(F, khi), await held(F, lhe)]).toEqual(["2 @ 60.00", "8 @ 180.00"]);
    const i = await sell(F, "6", "2026-10-09", { locationId: lhe }); expect(await journalByAccount(t.db, i.j.journalId)).toMatchObject({ "5000": "120.00" });
  });
});

describe("Stock entries", () => {
  it("need another person's approval", async () => {
    const d = (await docs.createStockDoc(t.admin, { kind: "adjustment", docDate: "2026-10-10", reason: "Damaged", locationId: khi, lines: [{ itemId: W, quantity: "-1" }] }))!, was = await held(W, khi);
    await expect(docs.decideStockDoc(t.admin, d, true)).rejects.toThrow(/someone else/); expect(await held(W, khi)).toBe(was);
    await docs.decideStockDoc(t.approver, d, false, "Show the goods first"); expect((await docs.getStockDoc(t.admin, d))!.d.status).toBe("rejected");
  });
  it("a count posts only the difference, valued at cost", async () => {
    const d = (await docs.createStockDoc(t.accountant, { kind: "count", docDate: "2026-10-31", reason: "Month end", locationId: khi }))!, g = (await docs.getStockDoc(t.accountant, d))!, w = g.lines.find((x) => x.i.id === W)!;
    expect(D(w.l.systemQty).toString()).toBe("18"); await docs.saveCount(t.accountant, d, { [w.l.id]: "16" }, true); await docs.decideStockDoc(t.approver, d, true);
    const after = (await docs.getStockDoc(t.accountant, d))!; expect(await journalByAccount(t.db, after.d.journalId!)).toEqual({ "1330": "-250.71", "5050": "250.71" }); // 2256.40 x 2/18
    expect(await held(W, khi)).toBe("16 @ 2005.69"); expect(await held(F, khi)).toBe("2 @ 60.00");
  });
  it("own use is charged to the department's expense, and can be reversed", async () => {
    const was = await held(W, khi), d = await entry({ kind: "issue", docDate: "2026-11-01", reason: "Office", locationId: khi, accountId: await id("6260"), lines: [{ itemId: W, quantity: "1" }] });
    expect(await journalByAccount(t.db, (await docs.getStockDoc(t.accountant, d))!.d.journalId!)).toEqual({ "6260": "125.36", "1330": "-125.36" }); await docs.reverseStockDoc(t.approver, d, "2026-11-02", "Not used"); expect(await held(W, khi)).toBe(was);
  });
  it("write-down sets the provision to cost less what the goods can be sold for, both ways", async () => {
    const all = await onHand(t.db, t.company.id, W), need = (nrv: string) => all.value.minus(all.qty.times(nrv)).toFixed(2); // 23 held at 2,860.10
    expect(`${all.qty} @ ${all.value.toFixed(2)}`).toBe("23 @ 2860.10");
    const a = await entry({ kind: "writedown", docDate: "2026-11-30", reason: "NRV", lines: [{ itemId: W, unitCost: "100" }] }); expect(await journalByAccount(t.db, (await docs.getStockDoc(t.accountant, a))!.d.journalId!)).toEqual({ "5050": need("100"), "1350": `-${need("100")}` }); expect(need("100")).toBe("560.10");
    const b = await entry({ kind: "writedown", docDate: "2026-12-01", reason: "Prices up", lines: [{ itemId: W, unitCost: "120" }] }); expect(await journalByAccount(t.db, (await docs.getStockDoc(t.accountant, b))!.d.journalId!)).toEqual({ "5050": "-460.00", "1350": "460.00" });
    const z = await entry({ kind: "writedown", docDate: "2026-12-02", reason: "Prices high", lines: [{ itemId: W, unitCost: "500" }] }); expect(await journalByAccount(t.db, (await docs.getStockDoc(t.accountant, z))!.d.journalId!)).toEqual({ "5050": "-100.10", "1350": "100.10" }); // never above cost
  });
  it("opening stock can be brought in against an account", async () => {
    const it2 = await saveItem(t.accountant, { ...base, code: "O", name: "Old part", inventoryAccountId: await id("1330") }), d = await entry({ kind: "opening", docDate: "2026-12-01", reason: "Go-live", locationId: khi, accountId: await id("3040"), lines: [{ itemId: it2, quantity: "4", unitCost: "25.5" }] });
    expect(await journalByAccount(t.db, (await docs.getStockDoc(t.accountant, d))!.d.journalId!)).toEqual({ "1330": "102.00", "3040": "-102.00" });
  });
});

describe("Safeguards and reports", () => {
  it("a debit note on a bill from before the item was kept in stock follows that bill's account", async () => {
    const plain = { ...base, code: "Q", name: "Valve", expenseAccountId: await id("5010") }, Q = await saveItem(t.accountant, { ...plain, stocked: false }), old = await buy(Q, "3", "100", "2026-11-01");
    await saveItem(t.accountant, { ...plain, inventoryAccountId: await id("1330") }, Q); await buy(Q, "2", "100", "2026-11-02");
    const [l] = (await getBill(t.accountant, old.id))!.lines;
    for (const goodsMoved of [true, false]) {
      const d = (await createSupplierNote(t.accountant, old.id, { date: "2026-11-05", noteNo: `CN-${goodsMoved}`, goodsMoved, lines: [{ lineId: l.line.id, quantity: "1", unitPrice: "10" }] }))!, j = (await postBill(t.accountant, d))!, by = await journalByAccount(t.db, j.journalId);
      expect(by["5010"]).toBe("-10.00"); expect(by["1330"]).toBeUndefined();
    }
    expect(await held(Q)).toBe("2 @ 200.00");
  });
  it("profit by item leaves out sales made before the item was kept in stock", async () => {
    const plain = { ...base, code: "P", name: "Pipe", revenueAccountId: await id("4000"), expenseAccountId: await id("5010") }, P = await saveItem(t.accountant, { ...plain, stocked: false });
    await sell(P, "5", "2026-11-01"); await saveItem(t.accountant, { ...plain, inventoryAccountId: await id("1330") }, P);
    await buy(P, "4", "50", "2026-11-02"); const i = await sell(P, "4", "2026-11-03");
    await sell(P, "4", "2026-11-04", { docType: "credit_note", originalInvoiceId: i.id, goodsMoved: false, lines: [{ itemId: P, description: "Discount", quantity: "4", unitPrice: "20" }] });
    expect((await rep.itemMargin(t.accountant, "2026-07-01", "2026-12-31")).find((r) => r.item.id === P)).toMatchObject({ qty: "4", sales: "720.00", cost: "200.00", margin: "520.00" });
  });
  it("only stock postings may touch a stock account", async () => {
    await expect(createJournal(t.accountant, { journalDate: "2026-12-01", description: "x", lines: [{ accountCode: "1330", debit: "5" }, { accountCode: "5050", credit: "5" }] })).rejects.toThrow(/kept by the stock records/);
    await expect(createBill(t.accountant, { vendorId: v, billDate: "2026-12-01", supplierInvoiceNo: "Z", lines: [{ description: "Loose goods", kind: "goods", quantity: "1", unitPrice: "5", accountId: await id("1330") }] })).rejects.toThrow(/kept by the stock records/);
  });
  it("costing cannot change, nor stock be turned off, while goods are held", async () => {
    const inventoryAccountId = await id("1330");
    await expect(saveItem(t.accountant, { ...base, code: "W", name: "Widget", inventoryAccountId, costing: "fifo" }, W)).rejects.toThrow(/cannot change/);
    await expect(saveItem(t.accountant, { ...base, code: "W", name: "Widget", stocked: false }, W)).rejects.toThrow(/still in stock/);
  });
  it("reconciles, ages and shows profit by item", async () => {
    const p = await t.period("2026-12").catch(() => null) ?? (await t.db.select().from(s.periods).where(eq(s.periods.endDate, "2026-12-31")))[0];
    expect((await reconciliations(t.accountant, p.id)).rows.find((r) => r.area === "stock")).toMatchObject({ difference: "0.00" });
    const on = await rep.stockOnHand(t.accountant, "2026-12-31"), ages = await rep.stockAge(t.accountant, "2026-12-31");
    for (const a of ages) expect(a.buckets.reduce((x, y) => x.plus(y), D(0)).toFixed(2)).toBe(a.value); expect(ages.reduce((x, a) => x.plus(a.value), D(0)).toFixed(2)).toBe(on.total);
    const m = (await rep.itemMargin(t.accountant, "2026-09-01", "2026-12-31")).find((r) => r.item.id === F)!; expect(m).toMatchObject({ qty: "30", sales: "6000.00", cost: "420.00", margin: "5580.00" }); // 124 + 176 + 120
    expect((await rep.stockCard(t.accountant, W)).rows[0].balance).toBe("23");
    expect((await alerts(t.accountant, "2026-12-23")).filter((a) => a.area === "Stock")).toHaveLength(0);
  });
});
