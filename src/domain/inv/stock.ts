/**
 * Stock costing (IAS 2). Every change in quantity or value is a row in stock_moves, posted in the same
 * transaction as the journal that carries its value, so the stock records and the ledger always agree.
 *   average  goods leave at the average cost of what is held at that location at the time of posting
 *   fifo     goods leave at the cost of the oldest delivery still held
 * Stock can never go below zero, on the date of the entry or on any later date.
 */
import { and, asc, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import { items, locations, stockLayers, stockMoves } from "@/db/schema";
import type { Tx } from "@/db/client";
import type { Ctx } from "../core/context";
import { assert } from "../core/errors";
import { D, round2, sum, type Decimal } from "../money";
import { postSystemJournal, type JournalLineInput } from "../gl/journals";

export const VARIANCE = "5050", WRITE_DOWN = "1350", DEFAULT_COGS = "5000";
export type Item = typeof items.$inferSelect;
export type StockItem = Item & { inventoryAccountId: number; cogsAccountId: number };
export type DocRef = { docType: "ar_invoice" | "ap_bill" | "goods_receipt" | "stock_doc" | "work_order"; docId: number; docNo: string };
type Piece = { qty: Decimal; value: Decimal; date: string };
type At = { item: StockItem; locationId: number; date: string; kind: string; doc: DocRef; poLineId?: number | null };

export const isStocked = (i: Item | undefined | null): i is StockItem => !!i?.stocked && !!i.inventoryAccountId && !!i.cogsAccountId;

/** A journal line for a signed amount: positive is a debit. The account is given by id or by code. */
export const signed = (account: number | string, amount: Decimal, rest: Partial<JournalLineInput> = {}): JournalLineInput =>
  ({ ...(typeof account === "number" ? { accountId: account } : { accountCode: account }), ...(amount.gte(0) ? { debit: amount.toFixed(2) } : { credit: amount.abs().toFixed(2) }), ...rest });

/** Lock the item so two postings cannot take the same units. */
export async function lockItem(tx: Tx, ctx: Ctx, itemId: number): Promise<StockItem> {
  const [i] = await tx.select().from(items).where(and(eq(items.id, itemId), eq(items.companyId, ctx.companyId))).for("update");
  assert(isStocked(i), `${i?.name ?? "This item"} is not kept in stock.`);
  return i;
}

export async function onHand(tx: Tx, companyId: number, itemId: number, locationId?: number | null, asOf?: string) {
  const [r] = await tx.select({ q: sql<string>`coalesce(sum(${stockMoves.quantity}), 0)`, v: sql<string>`coalesce(sum(${stockMoves.value}), 0)` }).from(stockMoves)
    .where(and(eq(stockMoves.companyId, companyId), eq(stockMoves.itemId, itemId), locationId ? eq(stockMoves.locationId, locationId) : undefined, asOf ? lte(stockMoves.moveDate, asOf) : undefined));
  return { qty: D(r.q), value: D(r.v) };
}

async function assertCovers(tx: Tx, item: StockItem, locationId: number, date: string, qty: Decimal) {
  const days = await tx.select({ d: stockMoves.moveDate, q: sql<string>`sum(${stockMoves.quantity})` }).from(stockMoves)
    .where(and(eq(stockMoves.companyId, item.companyId), eq(stockMoves.itemId, item.id), eq(stockMoves.locationId, locationId))).groupBy(stockMoves.moveDate).orderBy(asc(stockMoves.moveDate));
  let free = sum(days.filter((x) => x.d <= date).map((x) => x.q)), run = free;
  for (const x of days) if (x.d > date) { run = run.plus(x.q); if (run.lt(free)) free = run; }
  if (free.gte(qty)) return;
  const [l] = await tx.select().from(locations).where(eq(locations.id, locationId));
  assert(false, `${item.name}: ${qty.toString()} needed, but only ${free.toString()} can be taken from ${l?.name ?? "this location"} on ${date}.`, "stock");
}

const layersOf = (tx: Tx, item: StockItem, locationId: number, moveIds?: number[]) => tx.select().from(stockLayers)
  .where(and(eq(stockLayers.itemId, item.id), eq(stockLayers.locationId, locationId), sql`${stockLayers.qtyLeft} > 0`, moveIds ? inArray(stockLayers.moveId, moveIds.length ? moveIds : [-1]) : undefined))
  .orderBy(asc(stockLayers.layerDate), asc(stockLayers.id)).for("update");

async function addMove(tx: Tx, ctx: Ctx, at: At, qty: Decimal, value: Decimal, reversesId?: number) {
  const [m] = await tx.insert(stockMoves).values({ companyId: ctx.companyId, itemId: at.item.id, locationId: at.locationId, moveDate: at.date, kind: at.kind, quantity: qty.toFixed(4), value: value.toFixed(2),
    ...at.doc, poLineId: at.poLineId ?? null, reversesId: reversesId ?? null, createdBy: ctx.userId }).returning();
  return m;
}

export async function stockIn(tx: Tx, ctx: Ctx, at: At & { qty: Decimal; value: Decimal; pieces?: Piece[]; layerDate?: string; reversesId?: number }) {
  assert(at.qty.gt(0) && at.value.gte(0), `${at.item.name}: the quantity must be above zero.`);
  const m = await addMove(tx, ctx, at, at.qty, at.value, at.reversesId);
  if (at.item.costing === "fifo") {
    const pieces = at.pieces?.length ? at.pieces : [{ qty: at.qty, value: at.value, date: at.layerDate ?? at.date }];
    await tx.insert(stockLayers).values(pieces.map((p) => ({ companyId: ctx.companyId, itemId: at.item.id, locationId: at.locationId, layerDate: p.date, moveId: m.id, quantity: p.qty.toFixed(4), qtyLeft: p.qty.toFixed(4), valueLeft: p.value.toFixed(2) })));
  }
  return m;
}

/** Take goods out at cost. Returns the cost, and for FIFO the deliveries it came from. */
export async function stockOut(tx: Tx, ctx: Ctx, at: At & { qty: Decimal; reversesId?: number; onlyMove?: number }) {
  const { item, locationId, qty } = at;
  assert(qty.gt(0), `${item.name}: the quantity must be above zero.`);
  await assertCovers(tx, item, locationId, at.date, qty);
  let value = D(0); const pieces: Piece[] = [];
  if (item.costing === "fifo") {
    let need = qty;
    for (const l of await layersOf(tx, item, locationId, at.onlyMove ? [at.onlyMove] : undefined)) {
      if (need.lte(0)) break;
      const take = need.lt(l.qtyLeft) ? need : D(l.qtyLeft), v = take.eq(l.qtyLeft) ? D(l.valueLeft) : round2(D(l.valueLeft).times(take).div(l.qtyLeft));
      await tx.update(stockLayers).set({ qtyLeft: D(l.qtyLeft).minus(take).toFixed(4), valueLeft: D(l.valueLeft).minus(v).toFixed(2) }).where(eq(stockLayers.id, l.id));
      pieces.push({ qty: take, value: v, date: l.layerDate }); value = value.plus(v); need = need.minus(take);
    }
    assert(need.lte(0), `${item.name}: part of this delivery has already been used, so it cannot be taken back as it was. Enter a stock adjustment instead.`, "stock");
  } else {
    const h = await onHand(tx, ctx.companyId, item.id, locationId);
    value = qty.eq(h.qty) ? h.value : round2(h.value.times(qty).div(h.qty));
  }
  const move = await addMove(tx, ctx, at, qty.neg(), value.neg(), at.reversesId);
  return { value, pieces, move };
}

/**
 * Add to (or take from) the cost of goods already received, for example a price difference or freight.
 * Only the part that belongs to units still held can stay in stock: the caller charges the rest to cost of sales.
 */
export async function changeValue(tx: Tx, ctx: Ctx, at: At & { amount: Decimal; relatedQty: Decimal; moveIds: number[]; reversesId?: number }): Promise<Decimal> {
  const { item, locationId, amount } = at;
  if (amount.isZero()) return D(0);
  let kept = D(0);
  if (item.costing === "fifo") {
    const ls = await layersOf(tx, item, locationId, at.moveIds), left = sum(ls.map((l) => l.qtyLeft));
    if (left.gt(0)) {
      const share = left.gte(at.relatedQty) ? amount : round2(amount.times(left).div(at.relatedQty)); let rest = share;
      for (const [i, l] of ls.entries()) {
        const want = i === ls.length - 1 ? rest : round2(share.times(l.qtyLeft).div(left)), part = D(l.valueLeft).plus(want).isNegative() ? D(l.valueLeft).neg() : want;
        await tx.update(stockLayers).set({ valueLeft: D(l.valueLeft).plus(part).toFixed(2) }).where(eq(stockLayers.id, l.id)); kept = kept.plus(part); rest = rest.minus(want);
      }
    }
  } else {
    const h = await onHand(tx, ctx.companyId, item.id, locationId);
    if (h.qty.gt(0)) {
      kept = h.qty.gte(at.relatedQty) ? amount : round2(amount.times(h.qty).div(at.relatedQty));
      if (h.value.plus(kept).isNegative()) kept = h.value.neg();
    }
  }
  if (!kept.isZero()) await addMove(tx, ctx, at, D(0), kept, at.reversesId);
  return kept;
}

export const movesOf = (tx: Tx, doc: Pick<DocRef, "docType" | "docId">, itemId?: number) => tx.select().from(stockMoves)
  .where(and(eq(stockMoves.docType, doc.docType), eq(stockMoves.docId, doc.docId), itemId ? eq(stockMoves.itemId, itemId) : undefined)).orderBy(asc(stockMoves.id));

export async function linkJournal(tx: Tx, doc: DocRef, journalId: number) {
  await tx.update(stockMoves).set({ journalId }).where(and(eq(stockMoves.docType, doc.docType), eq(stockMoves.docId, doc.docId), isNull(stockMoves.journalId)));
}

/**
 * Undo a document's stock moves after its journal has been reversed. Goods put back return at the cost they left at;
 * goods taken back leave at today's cost, and any difference from the reversed journal goes to stock variances.
 */
export async function undoMoves(tx: Tx, ctx: Ctx, doc: DocRef, date: string, reversalJournalId?: number | null) {
  const all = await movesOf(tx, doc), undone = new Set(all.map((m) => m.reversesId)), todo = all.filter((m) => !m.reversesId && !undone.has(m.id)).sort((a, b) => Number(b.quantity) - Number(a.quantity));
  const lines: JournalLineInput[] = [];
  for (const m of todo) {
    const item = await lockItem(tx, ctx, m.itemId), at = { item, locationId: m.locationId, date, kind: "reversal", doc, poLineId: m.poLineId, reversesId: m.id };
    let actual: Decimal;
    if (D(m.quantity).lt(0)) { actual = D(m.value).neg(); await stockIn(tx, ctx, { ...at, qty: D(m.quantity).neg(), value: actual, layerDate: m.moveDate }); }
    else if (D(m.quantity).gt(0)) actual = (await stockOut(tx, ctx, { ...at, qty: D(m.quantity), onlyMove: m.id })).value.neg();
    else {
      const held = item.costing === "fifo" ? (await layersOf(tx, item, m.locationId)).map((l) => l.moveId) : [];
      actual = await changeValue(tx, ctx, { ...at, amount: D(m.value).neg(), relatedQty: D("0.0001"), moveIds: held });
    }
    const diff = actual.plus(m.value);
    if (!diff.isZero()) lines.push(signed(item.inventoryAccountId, diff, { locationId: m.locationId, description: `${item.name}: cost difference` }), signed(VARIANCE, diff.neg(), { locationId: m.locationId, description: `${item.name}: cost difference` }));
  }
  if (reversalJournalId) await linkJournal(tx, doc, reversalJournalId);
  if (lines.length) await postSystemJournal(tx, ctx, { journalDate: date, source: "stock", description: `Cost difference on reversing ${doc.docNo}`, sourceDocType: doc.docType, sourceDocId: doc.docId, sourceDocNo: doc.docNo, lines });
}

// ───────────── Used by invoices and bills ─────────────
type DocLine = { itemId: number | null; quantity: string; description: string };
type Seg = { locationId: number | null; departmentId: number | null; partyId?: number | null };

/** Cost of sales for a sales document, as journal lines to add to it. */
export async function salesStock(tx: Tx, ctx: Ctx, s: { doc: DocRef; date: string; lines: DocLine[]; seg: Seg; returnsOf: { id: number; number: string } | null; returnedOn: number[] }) {
  const out: JournalLineInput[] = [], all = new Map((await tx.select().from(items).where(eq(items.companyId, ctx.companyId))).map((i) => [i.id, i]));
  for (const l of s.lines) {
    if (!l.itemId || !isStocked(all.get(l.itemId))) continue;
    assert(s.seg.locationId, `${l.description}: choose the location the goods ${s.returnsOf ? "came back to" : "leave from"}.`);
    const item = await lockItem(tx, ctx, l.itemId), at = { item, locationId: s.seg.locationId, date: s.date, doc: s.doc }, qty = D(l.quantity);
    let cost: Decimal; // positive = goods left
    if (s.returnsOf) {
      const sold = await movesOf(tx, { docType: "ar_invoice", docId: s.returnsOf.id }, item.id), soldQty = sum(sold.map((m) => m.quantity)).neg(), soldCost = sum(sold.map((m) => m.value)).neg();
      const back = []; for (const id of [...s.returnedOn, s.doc.docId]) back.push(...await movesOf(tx, { docType: "ar_invoice", docId: id }, item.id));
      const backQty = sum(back.map((m) => m.quantity)), backCost = sum(back.map((m) => m.value)), now = backQty.plus(qty);
      assert(now.lte(soldQty), `${item.name}: ${qty.toString()} cannot come back, because ${s.returnsOf.number} took ${soldQty.toString()} out of stock and ${backQty.toString()} already came back. If only the price is changing, untick "Goods came back".`, "stock");
      const value = round2(soldCost.times(now).div(soldQty)).minus(backCost);
      await stockIn(tx, ctx, { ...at, kind: "sale_return", qty, value }); cost = value.neg();
    } else cost = (await stockOut(tx, ctx, { ...at, kind: "sale", qty })).value;
    out.push(signed(item.cogsAccountId, cost, { description: `Cost of ${l.description}`, ...s.seg }), signed(item.inventoryAccountId, cost.neg(), { description: `Cost of ${l.description}`, ...s.seg }));
  }
  return out;
}

/**
 * Stock side of a supplier bill or debit note. The caller has posted `posted` per line to the stock account
 * (positive = debit); the lines returned correct that to what stock really changed by.
 */
export async function purchaseStock(tx: Tx, ctx: Ctx, s: { doc: DocRef; date: string; seg: Seg; kind: "bill" | "return" | "price"; originalBillId?: number | null;
  lines: { itemId: number; quantity: string; description: string; posted: Decimal; poLineId: number | null }[] }) {
  const out: JournalLineInput[] = [];
  for (const l of s.lines) {
    const item = await lockItem(tx, ctx, l.itemId), qty = D(l.quantity);
    const received = l.poLineId ? await tx.select().from(stockMoves).where(and(eq(stockMoves.poLineId, l.poLineId), eq(stockMoves.docType, "goods_receipt"))) : [];
    const locationId = received[0]?.locationId ?? s.seg.locationId; assert(locationId, `${l.description}: choose the location the goods are kept at.`);
    const at = { item, locationId, date: s.date, doc: s.doc }; let changed: Decimal, other: number | string = item.cogsAccountId;
    if (s.kind === "return") { changed = (await stockOut(tx, ctx, { ...at, kind: "purchase_return", qty })).value.neg(); other = VARIANCE; }
    else if (s.kind === "bill" && !l.poLineId) { await stockIn(tx, ctx, { ...at, kind: "purchase", qty, value: l.posted }); changed = l.posted; }
    else {
      let ids = received.map((m) => m.id);
      if (s.kind === "price" && s.originalBillId) ids = await purchaseMoveIds(tx, s.originalBillId, item.id);
      changed = await changeValue(tx, ctx, { ...at, kind: "price_change", amount: l.posted, relatedQty: qty, moveIds: ids });
    }
    const diff = changed.minus(l.posted); if (diff.isZero()) continue;
    const rest = { ...s.seg, locationId, description: other !== VARIANCE ? `${l.description}: units already sold` : `${l.description}: cost difference on return` };
    out.push(signed(item.inventoryAccountId, diff, rest), signed(other, diff.neg(), rest));
  }
  return out;
}

/** The deliveries a bill paid for: its own, or the receipts of the order lines it was matched to. */
export async function purchaseMoveIds(tx: Tx, billId: number, itemId: number) {
  const rows = await tx.execute(sql`select m.id from stock_moves m where m.item_id = ${itemId} and m.quantity > 0 and ((m.doc_type = 'ap_bill' and m.doc_id = ${billId})
    or (m.doc_type = 'goods_receipt' and m.po_line_id in (select po_line_id from ap_bill_lines where bill_id = ${billId} and po_line_id is not null)))`);
  return (rows as unknown as { rows: { id: number }[] }).rows.map((r) => Number(r.id));
}
