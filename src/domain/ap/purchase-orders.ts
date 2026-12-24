/**
 * Purchase orders, goods received and matching.
 *   Order    approved by a second person; counts as a commitment against the budget. No journal.
 *   Receipt  Dr expense or stock / Cr goods received not invoiced (2040), at the order price.
 *   Bill     Dr 2040 at the order price, any accepted price difference to the expense, Cr payables.
 * Matching is three-way: a bill cannot exceed what was received, and its price must be within tolerance
 * of the order unless an approver accepts the difference.
 * Fixed-asset lines are not accrued on receipt: the bill posts them straight to the asset account so they
 * reach Additions from Payables with their tax.
 */
import { clearSignOffs, signOff } from "../workflow";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { accounts, apBillLines, apBills, goodsReceiptLines, goodsReceipts, items, parties, purchaseOrderLines, purchaseOrders, users } from "@/db/schema";
import type { Tx } from "@/db/client";
import type { Ctx } from "../core/context";
import { assert, translateDbError } from "../core/errors";
import { audit } from "../core/audit";
import { notifyDeclined } from "../notifications";
import { nextNumber } from "../core/sequences";
import { requirePermission } from "../core/permissions";
import { accountByCode, getParty } from "../core/lookup";
import { isDate } from "../core/dates";
import { D, formatMoney, round2, sum, type Decimal } from "../money";
import { fiscalYearForDate } from "../gl/periods";
import { postSystemJournal, reverseJournalTx, stockAccountIds } from "../gl/journals";
import { isStocked, linkJournal, lockItem, stockIn, undoMoves } from "../inv/stock";
import { fundsAvailable, activeBudget, SPEND_CLASSES } from "../gl/funds";

export const GRNI = "2040";
/** Price differences up to this many percent of the order price are accepted without approval. */
export const PRICE_TOLERANCE = 2;
export const isAssetAccount = (a: Pick<typeof accounts.$inferSelect, "code" | "class">) => a.class === "asset" && a.code >= "1500" && a.code < "1600";

export interface PoLineInput { itemId?: number | null; description: string; kind?: "goods" | "service"; quantity: string; unitPrice: string; accountId?: number | null }
export interface PoInput { vendorId: number; orderDate: string; expectedDate?: string | null; locationId?: number | null; departmentId?: number | null; notes?: string | null; lines: PoLineInput[] }

async function load(tx: Tx, ctx: Ctx, id: number) {
  const [po] = await tx.select().from(purchaseOrders).where(and(eq(purchaseOrders.id, id), eq(purchaseOrders.companyId, ctx.companyId))).for("update");
  assert(po, "Purchase order not found.");
  return po;
}

export async function savePurchaseOrder(ctx: Ctx, input: PoInput, id?: number) {
  requirePermission(ctx, "po.manage");
  assert(isDate(input.orderDate), "Enter the order date.");
  const given = input.lines.filter((l) => l.description?.trim() || l.itemId || l.quantity || l.unitPrice);
  assert(given.length, "Add at least one line.");
  try {
    return await ctx.db.transaction(async (tx) => {
      const vendor = await getParty(tx, ctx.companyId, input.vendorId);
      assert(vendor.isVendor && vendor.isActive, `${vendor.legalName} is not an active supplier.`);
      assert(!vendor.onHold, `${vendor.legalName} is on hold: ${vendor.holdReason ?? "no reason given"}.`);
      const its = await tx.select().from(items).where(eq(items.companyId, ctx.companyId)), accs = await tx.select().from(accounts).where(eq(accounts.companyId, ctx.companyId)), stockAccounts = await stockAccountIds(tx, ctx.companyId);
      const lines = given.map((l, i) => {
        const item = its.find((x) => x.id === l.itemId), acc = accs.find((a) => a.id === (isStocked(item) ? item.inventoryAccountId : l.accountId || item?.expenseAccountId)), n = `Line ${i + 1}`;
        assert(acc, `${n}: choose the account to charge.`);
        assert(!acc.isControl && (acc.class !== "liability" && acc.class !== "equity" && acc.class !== "revenue"), `${n}: ${acc.code} ${acc.name} cannot be charged by a purchase order.`);
        assert(isStocked(item) || !stockAccounts.has(acc.id), `${n}: ${acc.code} ${acc.name} is kept by the stock records. Choose an item that is kept in stock, or another account.`);
        assert(/^\d+(\.\d{1,4})?$/.test(l.quantity ?? "") && D(l.quantity).gt(0), `${n}: enter a quantity above zero.`);
        assert(/^\d+(\.\d{1,4})?$/.test(l.unitPrice ?? "") && D(l.unitPrice).gt(0), `${n}: enter a price above zero.`);
        const description = l.description?.trim() || item?.name; assert(description, `${n}: describe what is ordered.`);
        return { lineNo: i + 1, itemId: item?.id ?? null, description, kind: l.kind ?? item?.kind ?? "goods" as const, quantity: D(l.quantity).toFixed(4), unitPrice: D(l.unitPrice).toFixed(4), accountId: acc.id };
      });
      const values = { vendorId: vendor.id, orderDate: input.orderDate, expectedDate: input.expectedDate || null, locationId: input.locationId ?? null, departmentId: input.departmentId ?? null, notes: input.notes ?? null,
        total: sum(lines.map((l) => round2(D(l.quantity).times(l.unitPrice)))).toFixed(2) };
      let poId = id;
      if (poId) {
        const old = await load(tx, ctx, poId); assert(old.status === "draft", "Only a draft order can be edited.");
        await tx.update(purchaseOrders).set(values).where(eq(purchaseOrders.id, poId));
        await tx.delete(purchaseOrderLines).where(eq(purchaseOrderLines.poId, poId));
        await audit(tx, ctx, { entity: "purchase_order", entityId: poId, action: "update", oldValues: old, newValues: { ...old, ...values } });
      } else {
        const fy = await fiscalYearForDate(tx, ctx.companyId, input.orderDate);
        const number = await nextNumber(tx, ctx.companyId, "purchase_order", fy.taxYear);
        [{ id: poId }] = await tx.insert(purchaseOrders).values({ ...values, companyId: ctx.companyId, number, createdBy: ctx.userId }).returning({ id: purchaseOrders.id });
        await audit(tx, ctx, { entity: "purchase_order", entityId: poId, action: "create", newValues: { number, ...values } });
      }
      await tx.insert(purchaseOrderLines).values(lines.map((l) => ({ ...l, poId: poId! })));
      return poId;
    });
  } catch (e) { translateDbError(e); }
}

export async function submitPurchaseOrder(ctx: Ctx, id: number) {
  requirePermission(ctx, "po.manage");
  return ctx.db.transaction(async (tx) => {
    const po = await load(tx, ctx, id); assert(po.status === "draft", "This order was already submitted.");
    await tx.update(purchaseOrders).set({ status: "pending_approval" }).where(eq(purchaseOrders.id, id));
    await audit(tx, ctx, { entity: "purchase_order", entityId: id, action: "submit", newValues: { number: po.number, total: po.total } });
  });
}

/** What the order would do to the budget, line by line: shown to the approver, and enforced when the budget blocks. */
export async function orderFunds(tx: Tx, ctx: Ctx, id: number) {
  const [po] = await tx.select().from(purchaseOrders).where(and(eq(purchaseOrders.id, id), eq(purchaseOrders.companyId, ctx.companyId)));
  assert(po, "Purchase order not found.");
  const lines = await tx.select({ l: purchaseOrderLines, a: accounts }).from(purchaseOrderLines).innerJoin(accounts, eq(accounts.id, purchaseOrderLines.accountId)).where(eq(purchaseOrderLines.poId, id));
  const need = new Map<number, { a: typeof accounts.$inferSelect; amt: Decimal }>();
  for (const { l, a } of lines) if (SPEND_CLASSES.includes(a.class)) need.set(a.id, { a, amt: (need.get(a.id)?.amt ?? D(0)).plus(round2(D(l.quantity).times(l.unitPrice))) });
  const out = [];
  for (const { a, amt } of need.values()) {
    const f = await fundsAvailable(tx, ctx.companyId, po.orderDate, a.id, po.departmentId);
    if (f) out.push({ account: `${a.code} ${a.name}`, needed: amt.toFixed(2), available: f.available.toFixed(2), over: amt.gt(f.available), control: f.control });
  }
  return out;
}

export async function decidePurchaseOrder(ctx: Ctx, id: number, approve: boolean, note?: string) {
  requirePermission(ctx, "po.approve");
  return ctx.db.transaction(async (tx) => {
    const po = await load(tx, ctx, id);
    assert(po.status === "pending_approval", "Only an order waiting for approval can be decided.");
    assert(po.createdBy !== ctx.userId, "You prepared this order, so someone else must approve it (maker-checker).");
    if (approve) {
      const over = (await orderFunds(tx, ctx, id)).filter((f) => f.over);
      const active = await activeBudget(tx, ctx.companyId, po.orderDate);
      assert(!(over.length && active?.b.control === "block"), `Over budget: ${over.map((o) => `${o.account} has Rs ${formatMoney(o.available)} left, needs Rs ${formatMoney(o.needed)}`).join("; ")}.`);
      if (!(await signOff(tx, ctx, { document: "purchase_order", id, entity: "purchase_order", amount: po.total, departmentId: po.departmentId }))) return;
      await tx.update(purchaseOrders).set({ status: "approved", approvedBy: ctx.userId, approvedAt: new Date() }).where(eq(purchaseOrders.id, id));
    } else {
      assert(note?.trim(), "Say why it is being sent back.");
      await tx.update(purchaseOrders).set({ status: "draft" }).where(eq(purchaseOrders.id, id)); await clearSignOffs(tx, ctx, "purchase_order", id);
    }
    await audit(tx, ctx, { entity: "purchase_order", entityId: id, action: approve ? "approve" : "reject", newValues: { number: po.number }, reason: note });
    if (!approve) await notifyDeclined(tx, ctx, { to: po.createdBy, what: `Purchase order ${po.number}`, reason: note, href: `/ap/orders/${id}` });
  });
}

/** Cancel an order nothing has been received on, or close one that will receive no more. Either releases the budget. */
export async function closePurchaseOrder(ctx: Ctx, id: number, reason: string) {
  requirePermission(ctx, "po.manage");
  assert(reason?.trim(), "Give a reason.");
  return ctx.db.transaction(async (tx) => {
    const po = await load(tx, ctx, id); assert(!["closed", "cancelled"].includes(po.status), `This order is already ${po.status}.`);
    const lines = await tx.select().from(purchaseOrderLines).where(eq(purchaseOrderLines.poId, id));
    const status = lines.some((l) => D(l.receivedQty).gt(0)) ? "closed" as const : "cancelled" as const;
    await tx.update(purchaseOrders).set({ status }).where(eq(purchaseOrders.id, id));
    await audit(tx, ctx, { entity: "purchase_order", entityId: id, action: status === "closed" ? "close" : "cancel", oldValues: { status: po.status }, newValues: { status }, reason });
  });
}

export async function receiveGoods(ctx: Ctx, id: number, input: { date: string; deliveryNote?: string | null; locationId?: number | null; quantities: Record<number, string> }) {
  requirePermission(ctx, "po.manage");
  assert(isDate(input.date), "Enter the date received.");
  try {
    return await ctx.db.transaction(async (tx) => {
      const po = await load(tx, ctx, id);
      assert(po.status === "approved", "Goods can only be received on an approved order.");
      assert(input.date >= po.orderDate, "Goods cannot arrive before the order date.");
      const lines = await tx.select({ l: purchaseOrderLines, a: accounts }).from(purchaseOrderLines).innerJoin(accounts, eq(accounts.id, purchaseOrderLines.accountId)).where(eq(purchaseOrderLines.poId, id)).orderBy(asc(purchaseOrderLines.lineNo));
      const got = lines.map(({ l, a }) => {
        const raw = input.quantities[l.id] || "0"; assert(/^\d+(\.\d{1,4})?$/.test(raw), `Line ${l.lineNo}: enter a quantity.`);
        const qty = D(raw), left = D(l.quantity).minus(l.receivedQty);
        assert(qty.lte(left), `Line ${l.lineNo}: only ${left.toString()} left to receive.`);
        // Value is the change in the cumulative rounded value, so part deliveries always add up to the line total.
        const value = (q: Decimal) => round2(q.times(l.unitPrice));
        return { l, a, qty, amount: value(D(l.receivedQty).plus(qty)).minus(value(D(l.receivedQty))) };
      }).filter((g) => g.qty.gt(0));
      assert(got.length, "Enter the quantity received on at least one line.");
      // Goods kept in stock need a location: the order's, or the one chosen at the first delivery.
      const held = new Set((await tx.select().from(items).where(eq(items.companyId, ctx.companyId))).filter(isStocked).map((i) => i.id)), locationId = po.locationId ?? input.locationId ?? null;
      assert(locationId || !got.some((g) => g.l.itemId && held.has(g.l.itemId)), "Choose the location the goods are kept at.");
      if (locationId && !po.locationId) await tx.update(purchaseOrders).set({ locationId }).where(eq(purchaseOrders.id, id));
      const fy = await fiscalYearForDate(tx, ctx.companyId, input.date);
      const number = await nextNumber(tx, ctx.companyId, "goods_receipt", fy.taxYear);
      const [r] = await tx.insert(goodsReceipts).values({ companyId: ctx.companyId, number, poId: id, receiptDate: input.date, deliveryNote: input.deliveryNote || null, createdBy: ctx.userId }).returning();
      await tx.insert(goodsReceiptLines).values(got.map((g) => ({ receiptId: r.id, poLineId: g.l.id, quantity: g.qty.toFixed(4), amount: g.amount.toFixed(2) })));
      // Received first, so the commitment is released before the budget is checked for the actual cost.
      for (const g of got) await tx.update(purchaseOrderLines).set({ receivedQty: D(g.l.receivedQty).plus(g.qty).toFixed(4) }).where(eq(purchaseOrderLines.id, g.l.id));
      const accrue = got.filter((g) => !isAssetAccount(g.a));
      if (accrue.length) {
        const seg = { locationId, departmentId: po.departmentId, partyId: po.vendorId };
        const j = await postSystemJournal(tx, ctx, {
          journalDate: input.date, source: "po", description: `Goods received ${number} on ${po.number}`, sourceDocType: "goods_receipt", sourceDocId: r.id, sourceDocNo: number,
          lines: [...accrue.map((g) => ({ accountId: g.l.accountId, debit: g.amount.toFixed(2), description: g.l.description, ...seg })), { accountCode: GRNI, credit: sum(accrue.map((g) => g.amount)).toFixed(2), description: `${po.number} not yet invoiced`, ...seg }],
        });
        const doc = { docType: "goods_receipt" as const, docId: r.id, docNo: number };
        for (const g of accrue) if (g.l.itemId && held.has(g.l.itemId)) {
          const item = await lockItem(tx, ctx, g.l.itemId); assert(g.l.accountId === item.inventoryAccountId, `Line ${g.l.lineNo}: the order is charged to another account than the item's stock account.`);
          await stockIn(tx, ctx, { item, locationId: locationId!, date: input.date, kind: "purchase", doc, poLineId: g.l.id, qty: g.qty, value: g.amount });
        }
        await linkJournal(tx, doc, j.id);
        await tx.update(goodsReceipts).set({ journalId: j.id }).where(eq(goodsReceipts.id, r.id));
      }
      await audit(tx, ctx, { entity: "goods_receipt", entityId: r.id, action: "post", newValues: { number, order: po.number, amount: sum(got.map((g) => g.amount)).toFixed(2) } });
      return { id: r.id, number };
    });
  } catch (e) { translateDbError(e); }
}

/** Goods sent back before the supplier invoiced them. */
export async function reverseReceipt(ctx: Ctx, receiptId: number, date: string, reason: string) {
  requirePermission(ctx, "po.manage");
  assert(reason?.trim(), "Give a reason."); assert(isDate(date), "Enter the date.");
  try {
    return await ctx.db.transaction(async (tx) => {
      const [r] = await tx.select().from(goodsReceipts).where(and(eq(goodsReceipts.id, receiptId), eq(goodsReceipts.companyId, ctx.companyId))).for("update");
      assert(r && r.status === "posted", "This receipt is already reversed.");
      const rows = await tx.select({ g: goodsReceiptLines, l: purchaseOrderLines }).from(goodsReceiptLines).innerJoin(purchaseOrderLines, eq(purchaseOrderLines.id, goodsReceiptLines.poLineId)).where(eq(goodsReceiptLines.receiptId, receiptId));
      for (const { g, l } of rows) {
        const left = D(l.receivedQty).minus(g.quantity);
        assert(left.gte(l.billedQty), `Line ${l.lineNo} is already billed. Enter a supplier debit note instead.`);
        await tx.update(purchaseOrderLines).set({ receivedQty: left.toFixed(4) }).where(eq(purchaseOrderLines.id, l.id));
      }
      if (r.journalId) { const rev = await reverseJournalTx(tx, ctx, r.journalId, date, `Return of ${r.number}: ${reason}`); await undoMoves(tx, ctx, { docType: "goods_receipt", docId: r.id, docNo: r.number }, date, rev.id); }
      await tx.update(goodsReceipts).set({ status: "reversed" }).where(eq(goodsReceipts.id, receiptId));
      await audit(tx, ctx, { entity: "goods_receipt", entityId: receiptId, action: "reverse", newValues: { number: r.number }, reason });
    });
  } catch (e) { translateDbError(e); }
}

/** Bill lines for everything received but not yet billed, at order prices. Used by bills.createBillFromPo. */
export async function unbilledLines(tx: Tx, ctx: Ctx, id: number) {
  const [po] = await tx.select().from(purchaseOrders).where(and(eq(purchaseOrders.id, id), eq(purchaseOrders.companyId, ctx.companyId)));
  assert(po && (po.status === "approved" || po.status === "closed"), "Only an approved order can be billed.");
  const grni = await accountByCode(tx, ctx.companyId, GRNI);
  const rows = await tx.select({ l: purchaseOrderLines, a: accounts }).from(purchaseOrderLines).innerJoin(accounts, eq(accounts.id, purchaseOrderLines.accountId)).where(eq(purchaseOrderLines.poId, id)).orderBy(asc(purchaseOrderLines.lineNo));
  const drafts = await tx.select({ poLineId: apBillLines.poLineId, q: apBillLines.quantity }).from(apBillLines).innerJoin(apBills, eq(apBills.id, apBillLines.billId)).where(and(eq(apBills.poId, id), eq(apBills.status, "draft")));
  const lines = rows.map(({ l, a }) => ({ l, a, qty: D(l.receivedQty).minus(l.billedQty).minus(sum(drafts.filter((d) => d.poLineId === l.id).map((d) => d.q))) })).filter((x) => x.qty.gt(0))
    .map(({ l, a, qty }) => ({ poLineId: l.id, itemId: l.itemId, description: l.description, kind: l.kind, quantity: qty.toString(), unitPrice: D(l.unitPrice).toString(), accountId: isAssetAccount(a) ? a.id : grni.id }));
  return { po, lines };
}

/**
 * Match a bill to its order. Returns, per bill line, the amount to clear from 2040 and the price
 * difference to charge to the ordered account, and records the billed quantity.
 */
export async function matchBill(tx: Tx, bill: Pick<typeof apBills.$inferSelect, "id" | "number" | "matchApprovedBy">, lines: { poLineId: number | null; quantity: string; unitPrice: string; amount: string; lineNo: number }[]) {
  const ids = lines.map((l) => l.poLineId).filter((x): x is number => !!x);
  const out = new Map<number, { poAccountId: number; clear: string; difference: string; isAsset: boolean }>();
  if (!ids.length) return out;
  const pol = await tx.select({ l: purchaseOrderLines, a: accounts }).from(purchaseOrderLines).innerJoin(accounts, eq(accounts.id, purchaseOrderLines.accountId)).where(inArray(purchaseOrderLines.id, ids)).for("update", { of: purchaseOrderLines });
  const billed = new Map(pol.map(({ l }) => [l.id, D(l.billedQty)]));
  for (const b of lines) {
    if (!b.poLineId) continue;
    const { l, a } = pol.find((x) => x.l.id === b.poLineId)!, was = billed.get(l.id)!, now = was.plus(b.quantity);
    assert(now.lte(l.receivedQty), `Line ${b.lineNo}: billed quantity ${D(b.quantity).toString()} is more than the ${D(l.receivedQty).minus(was).toString()} received and not yet billed.`, "match");
    const off = D(b.unitPrice).minus(l.unitPrice).div(l.unitPrice).times(100);
    assert(off.abs().lte(PRICE_TOLERANCE) || bill.matchApprovedBy, `Line ${b.lineNo}: price ${D(b.unitPrice).toString()} differs from the order price ${D(l.unitPrice).toString()} by ${off.toFixed(1)}%. An approver must accept the difference before the bill can be posted.`, "match");
    const value = (q: Decimal) => round2(q.times(l.unitPrice)), clear = value(now).minus(value(was));
    billed.set(l.id, now);
    out.set(b.lineNo, { poAccountId: l.accountId, clear: clear.toFixed(2), difference: D(b.amount).minus(clear).toFixed(2), isAsset: isAssetAccount(a) });
  }
  for (const [id, q] of billed) await tx.update(purchaseOrderLines).set({ billedQty: q.toFixed(4) }).where(eq(purchaseOrderLines.id, id));
  return out;
}

/** A cancelled bill gives its quantity back to the order. */
export async function unmatchBill(tx: Tx, billId: number) {
  const lines = await tx.select().from(apBillLines).where(eq(apBillLines.billId, billId));
  for (const l of lines) if (l.poLineId) await tx.update(purchaseOrderLines).set({ billedQty: sql`${purchaseOrderLines.billedQty} - ${l.quantity}` }).where(eq(purchaseOrderLines.id, l.poLineId));
}

export async function listPurchaseOrders(ctx: Ctx, status?: string) {
  const rows = await ctx.db.select({ po: purchaseOrders, vendor: parties.legalName }).from(purchaseOrders).innerJoin(parties, eq(parties.id, purchaseOrders.vendorId))
    .where(and(eq(purchaseOrders.companyId, ctx.companyId), status ? eq(purchaseOrders.status, status as "draft") : undefined)).orderBy(desc(purchaseOrders.id));
  const v = await ctx.db.select({ id: purchaseOrderLines.poId, received: sql<string>`sum(round(${purchaseOrderLines.receivedQty} * ${purchaseOrderLines.unitPrice}, 2))`, billed: sql<string>`sum(round(${purchaseOrderLines.billedQty} * ${purchaseOrderLines.unitPrice}, 2))` })
    .from(purchaseOrderLines).innerJoin(purchaseOrders, eq(purchaseOrders.id, purchaseOrderLines.poId)).where(eq(purchaseOrders.companyId, ctx.companyId)).groupBy(purchaseOrderLines.poId);
  return rows.map((r) => { const x = v.find((y) => y.id === r.po.id); return { ...r, received: D(x?.received).toFixed(2), billed: D(x?.billed).toFixed(2) }; });
}

export async function getPurchaseOrder(ctx: Ctx, id: number) {
  const [r] = await ctx.db.select({ po: purchaseOrders, vendor: parties, by: users.name }).from(purchaseOrders).innerJoin(parties, eq(parties.id, purchaseOrders.vendorId)).innerJoin(users, eq(users.id, purchaseOrders.createdBy))
    .where(and(eq(purchaseOrders.id, id), eq(purchaseOrders.companyId, ctx.companyId)));
  if (!r) return null;
  const lines = await ctx.db.select({ l: purchaseOrderLines, a: accounts }).from(purchaseOrderLines).innerJoin(accounts, eq(accounts.id, purchaseOrderLines.accountId)).where(eq(purchaseOrderLines.poId, id)).orderBy(asc(purchaseOrderLines.lineNo));
  const receipts = await ctx.db.select({ r: goodsReceipts, value: sql<string>`(select coalesce(sum(amount), 0) from goods_receipt_lines where receipt_id = goods_receipts.id)` }).from(goodsReceipts).where(eq(goodsReceipts.poId, id)).orderBy(asc(goodsReceipts.id));
  const bills = await ctx.db.select().from(apBills).where(eq(apBills.poId, id)).orderBy(asc(apBills.id));
  return { ...r, lines, receipts, bills };
}
