/**
 * Stock entries. Everything except a transfer between locations needs a second person's approval, and posts then.
 *   Opening      Dr stock / Cr chosen account (or no journal, when the value is already in the opening balances)
 *   Adjustment   Dr or Cr stock / stock variances (5050) or another account
 *   Issue        Dr expense and department / Cr stock, at cost
 *   Transfer     Dr stock, new location / Cr stock, old location, at cost
 *   Count        the difference between what was counted and what the records said on the count date
 *   Landed cost  Dr stock / Cr freight and import charges (5040), for the units still held; the rest to cost of sales
 *   Write-down   the provision (1350) is set to cost less net realisable value (IAS 2), up or down
 */
import { clearSignOffs, signOff } from "../workflow";
import { and, asc, desc, eq, inArray, lte, sql } from "drizzle-orm";
import { accounts, apBills, goodsReceipts, items, journalLines, journals, locations, stockDocLines, stockDocs, stockMoves, users } from "@/db/schema";
import type { Tx } from "@/db/client";
import type { Ctx } from "../core/context";
import { assert, translateDbError } from "../core/errors";
import { audit } from "../core/audit";
import { notifyDeclined } from "../notifications";
import { isDate } from "../core/dates";
import { nextNumber } from "../core/sequences";
import { requirePermission } from "../core/permissions";
import { accountByCode } from "../core/lookup";
import { D, round2, sum } from "../money";
import { fiscalYearForDate, openPeriodForDate } from "../gl/periods";
import { postSystemJournal, reverseJournalTx, stockAccountIds, type JournalLineInput } from "../gl/journals";
import { VARIANCE, WRITE_DOWN, changeValue, isStocked, linkJournal, lockItem, movesOf, onHand, signed, stockIn, stockOut, undoMoves, type DocRef } from "./stock";

export const DOC_KINDS = {
  opening: "Opening stock", adjustment: "Stock adjustment", issue: "Issue for own use", transfer: "Transfer between locations",
  count: "Stock count", landed: "Landed cost", writedown: "Write-down review",
} as const;
export type DocKind = keyof typeof DOC_KINDS;

export interface StockDocInput {
  kind: DocKind; docDate: string; locationId?: number | null; toLocationId?: number | null; accountId?: number | null; departmentId?: number | null; reason: string;
  /** Opening stock whose value is already in the opening balances. */
  alreadyInLedger?: boolean;
  method?: "value" | "quantity" | null; amount?: string | null; receiptId?: number | null; billId?: number | null;
  lines?: { itemId?: number | null; quantity?: string | null; unitCost?: string | null }[];
}

const number = (v: string | null | undefined, what: string, signedOk = false) => {
  const s = (v ?? "").replace(/,/g, "").trim();
  assert((signedOk ? /^[-+]?\d+(\.\d{1,4})?$/ : /^\d+(\.\d{1,4})?$/).test(s), `${what}: enter a number with up to 4 decimals.`); return D(s);
};
const blank = (v?: string | null) => !v?.trim();

async function load(tx: Tx, ctx: Ctx, id: number) {
  const [d] = await tx.select().from(stockDocs).where(and(eq(stockDocs.id, id), eq(stockDocs.companyId, ctx.companyId))).for("update");
  assert(d, "Stock entry not found."); return d;
}
const ref = (d: Pick<typeof stockDocs.$inferSelect, "id" | "number">): DocRef => ({ docType: "stock_doc", docId: d.id, docNo: d.number });
const itemName = async (tx: Tx, id: number) => (await tx.select().from(items).where(eq(items.id, id)))[0].name;

export async function createStockDoc(ctx: Ctx, input: StockDocInput) {
  requirePermission(ctx, "stock.manage");
  const { kind } = input;
  assert(kind in DOC_KINDS, "Choose the type of entry."); assert(isDate(input.docDate), "Enter the date."); assert(input.reason?.trim(), "Say what this entry is for.");
  try {
    return await ctx.db.transaction(async (tx) => {
      const locs = await tx.select().from(locations).where(eq(locations.companyId, ctx.companyId)), its = await tx.select().from(items).where(eq(items.companyId, ctx.companyId));
      const place = (id: number | null | undefined, what: string) => { const l = locs.find((x) => x.id === id); assert(l, `Choose the ${what}.`); return l.id; };
      const located = !["landed", "writedown"].includes(kind), locationId = located ? place(input.locationId, kind === "transfer" ? "location the goods leave" : "location") : null;
      const toLocationId = kind === "transfer" ? place(input.toLocationId, "location the goods go to") : null;
      assert(kind !== "transfer" || locationId !== toLocationId, "Choose two different locations.");
      let accountId: number | null = null;
      if (kind === "issue") assert(input.accountId, "Choose the expense account to charge.");
      if (kind === "opening" && !input.alreadyInLedger) assert(input.accountId, "Choose the account the opening value comes from, or tick that it is already in the opening balances.");
      if (["opening", "adjustment", "issue", "count", "landed"].includes(kind) && !(kind === "opening" && input.alreadyInLedger)) {
        const acc = input.accountId ? (await tx.select().from(accounts).where(and(eq(accounts.id, input.accountId), eq(accounts.companyId, ctx.companyId))))[0] : await accountByCode(tx, ctx.companyId, kind === "landed" ? "5040" : VARIANCE);
        assert(acc?.isActive && !acc.isControl, "Choose an account that can be posted to.");
        assert(!(await stockAccountIds(tx, ctx.companyId)).has(acc.id), "The other side of a stock entry cannot be a stock account."); accountId = acc.id;
      }

      let lines: { itemId: number; quantity: string | null; unitCost?: string | null; systemQty?: string | null; value?: string | null; moveId?: number | null }[] = [], amount: string | null = null;
      if (kind === "count") {
        const all = its.filter((i) => isStocked(i) && i.isActive); assert(all.length, "No items are kept in stock yet. Open Items and turn on stock for the items you hold.");
        for (const i of all) lines.push({ itemId: i.id, quantity: null, systemQty: (await onHand(tx, ctx.companyId, i.id, locationId, input.docDate)).qty.toFixed(4) });
      } else if (kind === "landed") {
        const total = number(input.amount, "Amount to add"); assert(total.gt(0) && total.eq(round2(total)), "Enter the amount to add to the goods, in rupees and paisa."); amount = total.toFixed(2);
        assert(!!input.receiptId !== !!input.billId, "Choose the delivery this cost belongs to.");
        const doc = input.receiptId ? (await tx.select().from(goodsReceipts).where(and(eq(goodsReceipts.id, input.receiptId), eq(goodsReceipts.companyId, ctx.companyId))))[0] : (await tx.select().from(apBills).where(and(eq(apBills.id, input.billId!), eq(apBills.companyId, ctx.companyId))))[0];
        assert(doc?.status === "posted", "Choose a posted delivery.");
        const moves = (await movesOf(tx, { docType: input.receiptId ? "goods_receipt" : "ap_bill", docId: doc.id })).filter((m) => D(m.quantity).gt(0) && !m.reversesId);
        assert(moves.length, "Nothing on that delivery is kept in stock.");
        assert(input.docDate >= moves[0].moveDate, "The cost cannot be dated before the delivery.");
        const base = (m: (typeof moves)[number]) => D(input.method === "quantity" ? m.quantity : m.value), whole = sum(moves.map(base)); assert(whole.gt(0), "The delivery has no value to share the cost by. Share it by quantity.");
        let run = D(0), done = D(0);
        lines = moves.map((m) => { run = run.plus(base(m)); const upTo = round2(total.times(run).div(whole)), v = upTo.minus(done); done = upTo; return { itemId: m.itemId, quantity: m.quantity, value: v.toFixed(2), moveId: m.id }; });
      } else {
        const given = (input.lines ?? []).filter((l) => l.itemId || !blank(l.quantity) || !blank(l.unitCost)); assert(given.length, "Add at least one item.");
        lines = given.map((l, i) => {
          const n = `Line ${i + 1}`, item = its.find((x) => x.id === l.itemId); assert(item, `${n}: choose an item.`); assert(isStocked(item), `${n}: ${item.name} is not kept in stock. Turn stock on for it in Items first.`);
          assert(given.findIndex((x) => x.itemId === l.itemId) === i, `${n}: ${item.name} is already on this entry.`);
          if (kind === "writedown") return { itemId: item.id, quantity: null, unitCost: number(l.unitCost, `${n}, selling price less costs to sell`).toFixed(4) };
          const q = number(l.quantity, `${n}, quantity`, kind === "adjustment"); assert(kind === "adjustment" ? !q.isZero() : q.gt(0), `${n}: enter a quantity${kind === "adjustment" ? "" : " above zero"}.`);
          if (kind === "opening") assert(!blank(l.unitCost), `${n}: enter the cost of one unit.`);
          return { itemId: item.id, quantity: q.toFixed(4), unitCost: ["opening", "adjustment"].includes(kind) && !blank(l.unitCost) && q.gt(0) ? number(l.unitCost, `${n}, cost`).toFixed(4) : null };
        });
      }
      const fy = await fiscalYearForDate(tx, ctx.companyId, input.docDate), no = await nextNumber(tx, ctx.companyId, "stock_doc", fy.taxYear);
      const [d] = await tx.insert(stockDocs).values({ companyId: ctx.companyId, number: no, kind, docDate: input.docDate, locationId, toLocationId, accountId, departmentId: input.departmentId ?? null, reason: input.reason.trim(),
        method: kind === "landed" ? input.method ?? "value" : null, amount, receiptId: kind === "landed" ? input.receiptId ?? null : null, billId: kind === "landed" ? input.billId ?? null : null, status: kind === "count" ? "draft" : "pending_approval", createdBy: ctx.userId }).returning();
      await tx.insert(stockDocLines).values(lines.map((l, i) => ({ ...l, docId: d.id, lineNo: i + 1 })));
      await audit(tx, ctx, { entity: "stock_doc", entityId: d.id, action: "create", newValues: { number: no, name: DOC_KINDS[kind], date: input.docDate, reason: input.reason } });
      if (kind === "transfer") await post(tx, ctx, d);
      return d.id;
    });
  } catch (e) { translateDbError(e); }
}

/** Save the counted quantities; `submit` sends the sheet for approval. Lines left blank were not counted and are not changed. */
export async function saveCount(ctx: Ctx, id: number, counted: Record<number, string>, submit: boolean) {
  requirePermission(ctx, "stock.manage");
  await ctx.db.transaction(async (tx) => {
    const d = await load(tx, ctx, id); assert(d.kind === "count" && d.status === "draft", "This count was already submitted.");
    const lines = await tx.select().from(stockDocLines).where(eq(stockDocLines.docId, id)); let n = 0;
    for (const l of lines) {
      const raw = counted[l.id], q = blank(raw) ? null : number(raw, await itemName(tx, l.itemId)).toFixed(4); if (q != null) n++;
      await tx.update(stockDocLines).set({ quantity: q }).where(eq(stockDocLines.id, l.id));
    }
    if (submit) { assert(n, "Enter the counted quantity for at least one item."); await tx.update(stockDocs).set({ status: "pending_approval" }).where(eq(stockDocs.id, id)); }
    await audit(tx, ctx, { entity: "stock_doc", entityId: id, action: submit ? "submit" : "update", newValues: { number: d.number, counted: n } });
  });
}

/** Send a saved count sheet for approval as it stands. */
export async function submitCount(ctx: Ctx, id: number) {
  const lines = await ctx.db.select().from(stockDocLines).innerJoin(stockDocs, eq(stockDocs.id, stockDocLines.docId)).where(and(eq(stockDocLines.docId, id), eq(stockDocs.companyId, ctx.companyId)));
  return saveCount(ctx, id, Object.fromEntries(lines.map(({ stock_doc_lines: l }) => [l.id, l.quantity ?? ""])), true);
}

export async function decideStockDoc(ctx: Ctx, id: number, approve: boolean, note?: string) {
  requirePermission(ctx, "stock.approve");
  try {
    await ctx.db.transaction(async (tx) => {
      const d = await load(tx, ctx, id); assert(d.status === "pending_approval", "This entry is not waiting for approval.");
      assert(d.createdBy !== ctx.userId, "You prepared this entry, so someone else must approve it (maker-checker).");
      if (!approve) {
        assert(note?.trim(), "Say why it is being sent back.");
        await tx.update(stockDocs).set({ status: d.kind === "count" ? "draft" : "rejected" }).where(eq(stockDocs.id, id));
        await clearSignOffs(tx, ctx, "stock", id);
        await audit(tx, ctx, { entity: "stock_doc", entityId: id, action: "reject", newValues: { number: d.number }, reason: note });
        await notifyDeclined(tx, ctx, { to: d.createdBy, what: `Stock entry ${d.number}`, reason: note, href: `/inv/entries/${id}` }); return;
      }
      const size = d.amount ?? (await tx.select({ v: sql<string>`coalesce(sum(abs(coalesce(${stockDocLines.value}, ${stockDocLines.quantity} * ${stockDocLines.unitCost}, 0))), 0)` }).from(stockDocLines).where(eq(stockDocLines.docId, id)))[0].v;
      if (!(await signOff(tx, ctx, { document: "stock", id, entity: "stock_doc", amount: size, departmentId: d.departmentId }))) return;
      await audit(tx, ctx, { entity: "stock_doc", entityId: id, action: "approve", newValues: { number: d.number } });
      await post(tx, ctx, d);
    });
  } catch (e) { translateDbError(e); }
}

/** Withdraw an entry that has not been posted. */
export async function cancelStockDoc(ctx: Ctx, id: number, reason: string) {
  requirePermission(ctx, "stock.manage"); assert(reason?.trim(), "Give a reason.");
  await ctx.db.transaction(async (tx) => {
    const d = await load(tx, ctx, id); assert(["draft", "pending_approval"].includes(d.status), "Only an entry that is not yet posted can be withdrawn.");
    await tx.update(stockDocs).set({ status: "cancelled" }).where(eq(stockDocs.id, id));
    await audit(tx, ctx, { entity: "stock_doc", entityId: id, action: "cancel", newValues: { number: d.number }, reason });
  });
}

async function post(tx: Tx, ctx: Ctx, d: typeof stockDocs.$inferSelect) {
  await openPeriodForDate(tx, ctx.companyId, d.docDate);
  const lines = await tx.select().from(stockDocLines).where(eq(stockDocLines.docId, d.id)).orderBy(asc(stockDocLines.lineNo)), doc = ref(d), jl: JournalLineInput[] = [];
  const setLine = (id: number, v: Partial<typeof stockDocLines.$inferInsert>) => tx.update(stockDocLines).set(v).where(eq(stockDocLines.id, id));
  const seg = { locationId: d.locationId, departmentId: d.departmentId };
  if (d.kind === "writedown") {
    // The review covers the whole company: items not listed need no provision.
    let need = D(0);
    for (const l of lines) {
      const h = await onHand(tx, ctx.companyId, l.itemId, null, d.docDate), short = h.value.minus(round2(h.qty.times(l.unitCost!))), v = short.gt(0) ? short : D(0);
      need = need.plus(v); await setLine(l.id, { quantity: h.qty.toFixed(4), value: v.toFixed(2) });
    }
    const prov = await accountByCode(tx, ctx.companyId, WRITE_DOWN);
    const [g] = await tx.select({ v: sql<string>`coalesce(sum(${journalLines.credit} - ${journalLines.debit}), 0)` }).from(journalLines).innerJoin(journals, eq(journals.id, journalLines.journalId))
      .where(and(eq(journals.companyId, ctx.companyId), inArray(journals.status, ["posted", "reversed"]), eq(journalLines.accountId, prov.id), lte(journals.journalDate, d.docDate)));
    const move = need.minus(g.v), text = move.gte(0) ? "Stock written down to what it can be sold for" : "Stock write-down no longer needed";
    if (!move.isZero()) jl.push(signed(VARIANCE, move, { description: text }), signed(prov.id, move.neg(), { description: text }));
  } else for (const l of lines) {
    if (l.quantity == null) continue; // not counted
    const item = await lockItem(tx, ctx, l.itemId);
    if (d.kind === "landed") {
      const [m] = await tx.select().from(stockMoves).where(eq(stockMoves.id, l.moveId!)), [undone] = await tx.select().from(stockMoves).where(eq(stockMoves.reversesId, l.moveId!));
      assert(!undone, "The delivery this cost belongs to has been reversed.");
      const v = D(l.value), kept = await changeValue(tx, ctx, { item, locationId: m.locationId, date: d.docDate, kind: "landed_cost", doc, amount: v, relatedQty: D(m.quantity), moveIds: [m.id] }), at = { ...seg, locationId: m.locationId };
      jl.push(signed(item.inventoryAccountId, kept, { description: `Landed cost: ${item.name}`, ...at }), signed(item.cogsAccountId, v.minus(kept), { description: `Landed cost on units already sold: ${item.name}`, ...at }), signed(d.accountId!, v.neg(), { description: `Landed cost: ${item.name}`, ...at }));
      continue;
    }
    const at = { item, locationId: d.locationId!, date: d.docDate, kind: d.kind, doc }; let qty = D(l.quantity);
    if (d.kind === "transfer") {
      const o = await stockOut(tx, ctx, { ...at, qty });
      await stockIn(tx, ctx, { ...at, locationId: d.toLocationId!, qty, value: o.value, pieces: o.pieces }); await setLine(l.id, { value: o.value.toFixed(2) });
      jl.push(signed(item.inventoryAccountId, o.value, { ...seg, locationId: d.toLocationId, description: `Transfer in: ${item.name}` }), signed(item.inventoryAccountId, o.value.neg(), { ...seg, description: `Transfer out: ${item.name}` }));
      continue;
    }
    if (d.kind === "issue") qty = qty.neg();
    if (d.kind === "count") { const was = (await onHand(tx, ctx.companyId, l.itemId, d.locationId, d.docDate)).qty; await setLine(l.id, { systemQty: was.toFixed(4) }); qty = qty.minus(was); }
    let v = D(0);
    if (qty.gt(0)) {
      let cost = l.unitCost ? D(l.unitCost) : null;
      if (!cost) { const h = await onHand(tx, ctx.companyId, l.itemId, d.locationId), all = h.qty.gt(0) ? h : await onHand(tx, ctx.companyId, l.itemId); assert(all.qty.gt(0), `${item.name}: none is held, so its cost is not known. Enter an adjustment with the cost of one unit.`); cost = all.value.div(all.qty); }
      v = round2(qty.times(cost)); await stockIn(tx, ctx, { ...at, qty, value: v });
    } else if (qty.lt(0)) v = (await stockOut(tx, ctx, { ...at, qty: qty.neg() })).value.neg();
    await setLine(l.id, { value: v.toFixed(2) });
    if (d.accountId) jl.push(signed(item.inventoryAccountId, v, { ...seg, description: item.name }), signed(d.accountId, v.neg(), { ...seg, description: item.name }));
  }
  let journalId: number | null = null;
  if (jl.some((l) => D(l.debit ?? 0).gt(0))) {
    const j = await postSystemJournal(tx, ctx, { journalDate: d.docDate, source: "stock", description: `${DOC_KINDS[d.kind as DocKind]} ${d.number}: ${d.reason}`, sourceDocType: "stock_doc", sourceDocId: d.id, sourceDocNo: d.number, lines: jl });
    journalId = j.id; await linkJournal(tx, doc, j.id);
  }
  await tx.update(stockDocs).set({ status: "posted", journalId, ...(d.kind === "transfer" ? {} : { approvedBy: ctx.userId, approvedAt: new Date() }) }).where(eq(stockDocs.id, d.id));
  await audit(tx, ctx, { entity: "stock_doc", entityId: d.id, action: "post", newValues: { number: d.number } });
}

export async function reverseStockDoc(ctx: Ctx, id: number, date: string, reason: string) {
  requirePermission(ctx, "stock.approve"); assert(reason?.trim(), "Give a reason."); assert(isDate(date), "Enter the date.");
  try {
    await ctx.db.transaction(async (tx) => {
      const d = await load(tx, ctx, id); assert(d.status === "posted", "Only a posted entry can be reversed."); assert(date >= d.docDate, "The reversal cannot be dated before the entry.");
      await openPeriodForDate(tx, ctx.companyId, date);
      const r = d.journalId ? await reverseJournalTx(tx, ctx, d.journalId, date, reason) : null;
      await undoMoves(tx, ctx, ref(d), date, r?.id);
      await tx.update(stockDocs).set({ status: "reversed" }).where(eq(stockDocs.id, id));
      await audit(tx, ctx, { entity: "stock_doc", entityId: id, action: "reverse", newValues: { number: d.number }, reason });
    });
  } catch (e) { translateDbError(e); }
}

export async function listStockDocs(ctx: Ctx, f: { status?: string; kind?: string } = {}) {
  return ctx.db.select({ d: stockDocs, by: users.name, location: locations.name, value: sql<string>`(select coalesce(sum(value), 0) from stock_doc_lines where doc_id = ${stockDocs.id})` }).from(stockDocs)
    .innerJoin(users, eq(users.id, stockDocs.createdBy)).leftJoin(locations, eq(locations.id, stockDocs.locationId))
    .where(and(eq(stockDocs.companyId, ctx.companyId), f.status ? eq(stockDocs.status, f.status) : undefined, f.kind ? eq(stockDocs.kind, f.kind) : undefined)).orderBy(desc(stockDocs.id)).limit(300);
}

export async function getStockDoc(ctx: Ctx, id: number) {
  const [r] = await ctx.db.select({ d: stockDocs, by: users.name, account: accounts, journal: journals.number }).from(stockDocs).innerJoin(users, eq(users.id, stockDocs.createdBy))
    .leftJoin(accounts, eq(accounts.id, stockDocs.accountId)).leftJoin(journals, eq(journals.id, stockDocs.journalId)).where(and(eq(stockDocs.id, id), eq(stockDocs.companyId, ctx.companyId)));
  if (!r) return null;
  const lines = await ctx.db.select({ l: stockDocLines, i: items }).from(stockDocLines).innerJoin(items, eq(items.id, stockDocLines.itemId)).where(eq(stockDocLines.docId, id)).orderBy(asc(stockDocLines.lineNo));
  const locs = await ctx.db.select().from(locations).where(eq(locations.companyId, ctx.companyId)), loc = (x: number | null) => locs.find((l) => l.id === x)?.name ?? null;
  const approver = r.d.approvedBy ? (await ctx.db.select({ n: users.name }).from(users).where(eq(users.id, r.d.approvedBy)))[0]?.n ?? null : null;
  const source = r.d.receiptId ? (await ctx.db.select({ n: goodsReceipts.number }).from(goodsReceipts).where(eq(goodsReceipts.id, r.d.receiptId)))[0]?.n : r.d.billId ? (await ctx.db.select({ n: apBills.number }).from(apBills).where(eq(apBills.id, r.d.billId)))[0]?.n : null;
  return { ...r, lines, location: loc(r.d.locationId), toLocation: loc(r.d.toLocationId), approver, source };
}

/** Deliveries that extra costs can be added to: receipts and direct bills with stock on them. */
export async function deliveries(ctx: Ctx) {
  const rows = await ctx.db.select().from(stockMoves).where(and(eq(stockMoves.companyId, ctx.companyId), inArray(stockMoves.docType, ["goods_receipt", "ap_bill"]))).orderBy(desc(stockMoves.id)), undone = new Set(rows.map((m) => m.reversesId));
  const out = new Map<string, { key: string; no: string; date: string; value: string }>();
  for (const m of rows) if (D(m.quantity).gt(0) && !m.reversesId && !undone.has(m.id)) { const key = `${m.docType}:${m.docId}`, c = out.get(key); out.set(key, { key, no: m.docNo, date: m.moveDate, value: D(c?.value).plus(m.value).toFixed(2) }); }
  return [...out.values()].slice(0, 200);
}
