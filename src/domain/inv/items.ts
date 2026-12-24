/** Item master: what is bought and sold, how it is taxed, and whether it is counted in stock. */
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { accounts, apBillLines, apBills, items, purchaseOrderLines, purchaseOrders, stockMoves } from "@/db/schema";
import type { Ctx } from "../core/context";
import { assert, translateDbError } from "../core/errors";
import { audit } from "../core/audit";
import { requirePermission } from "../core/permissions";
import { D } from "../money";
import { DEFAULT_COGS } from "./stock";

export interface ItemInput {
  code: string; name: string; kind: "goods" | "service"; hsCode?: string | null; uom?: string | null; taxCategory: Exclude<(typeof items.$inferInsert)["taxCategory"], undefined>; retailPrice?: string | null; defaultPrice?: string | null;
  revenueAccountId?: number | null; expenseAccountId?: number | null; stocked?: boolean; inventoryAccountId?: number | null; cogsAccountId?: number | null; costing?: string | null; reorderLevel?: string | null; isActive?: boolean;
}
const price = (v: string | null | undefined, what: string, dp = 2) => { if (!v) return null; assert(new RegExp(`^\\d+(\\.\\d{1,${dp}})?$`).test(v), `${what}: enter a number.`); return D(v).toFixed(dp); };

type Item = typeof items.$inferSelect;
/** Check an item and turn it into the row to store. Shared by the item screen and Upload data. */
export function itemValues(accs: (typeof accounts.$inferSelect)[], i: ItemInput, old?: Item) {
  assert(i.code?.trim() && i.name?.trim(), "Enter a code and a name."); assert(["goods", "service"].includes(i.kind), "Choose goods or service.");
  assert(i.taxCategory !== "retail_price" || i.retailPrice, "Goods taxed on retail price need the printed retail price.");
  const pick = (x: number | null | undefined, ok: (a: (typeof accs)[number]) => boolean, why: string) => { if (!x) return null; const a = accs.find((y) => y.id === x); assert(a && a.isActive && !a.isControl && ok(a), why); return a.id; };
  const stocked = !!i.stocked; assert(!stocked || i.kind === "goods", "Only goods can be kept in stock.");
  const inventoryAccountId = stocked ? pick(i.inventoryAccountId, (a) => a.class === "asset" && a.code >= "1300" && a.code < "1340" || a.code === "1360", "Choose a stock account (raw materials, finished goods, trading goods or stores).") : old?.inventoryAccountId ?? null;
  assert(!stocked || inventoryAccountId, "Choose the stock account.");
  const costing = i.costing || "average"; assert(["average", "fifo"].includes(costing), "Choose how stock is costed.");
  const cogs = () => { const a = accs.find((x) => x.code === DEFAULT_COGS); assert(a, `Account ${DEFAULT_COGS} is missing from the chart of accounts.`); return a.id; };
  return { code: i.code.trim(), name: i.name.trim(), kind: i.kind, hsCode: i.hsCode?.trim() || null, uom: i.uom?.trim() || "Numbers, pieces, units", taxCategory: i.taxCategory, retailPrice: price(i.retailPrice, "Retail price"), defaultPrice: price(i.defaultPrice, "Selling price"),
    revenueAccountId: pick(i.revenueAccountId, (a) => a.class === "revenue", "Choose a revenue account for sales."), expenseAccountId: pick(i.expenseAccountId, (a) => ["asset", "cost_of_sales", "operating_expense", "other"].includes(a.class), "Choose an expense or asset account for purchases."),
    stocked, inventoryAccountId, costing, reorderLevel: stocked ? price(i.reorderLevel, "Reorder level", 4) : null, isActive: i.isActive ?? true,
    cogsAccountId: stocked ? pick(i.cogsAccountId, (a) => a.class === "cost_of_sales" || a.class === "operating_expense", "Choose a cost of sales account.") ?? cogs() : old?.cogsAccountId ?? null };
}

export async function saveItem(ctx: Ctx, i: ItemInput, id?: number) {
  requirePermission(ctx, "master.edit"); assert(i.code?.trim(), "Enter a code and a name.");
  try {
    return await ctx.db.transaction(async (tx) => {
      const [old] = id ? await tx.select().from(items).where(and(eq(items.id, id), eq(items.companyId, ctx.companyId))).for("update") : []; assert(!id || old, "Item not found.");
      const [taken] = await tx.select().from(items).where(and(eq(items.companyId, ctx.companyId), eq(items.code, i.code.trim()), id ? ne(items.id, id) : undefined)); assert(!taken, `Code ${i.code.trim()} is already used by ${taken?.name}.`);
      const accs = await tx.select().from(accounts).where(eq(accounts.companyId, ctx.companyId));
      const v = itemValues(accs, i, old), { stocked, inventoryAccountId } = v;
      if (old) {
        const [m] = await tx.select({ n: sql<number>`count(*)::int`, q: sql<string>`coalesce(sum(${stockMoves.quantity}), 0)`, v: sql<string>`coalesce(sum(${stockMoves.value}), 0)` }).from(stockMoves).where(eq(stockMoves.itemId, old.id));
        if (m.n) {
          const open = !D(m.q).isZero() || !D(m.v).isZero();
          assert(!open || (stocked && v.isActive), `${D(m.q).toString()} are still in stock, so stock cannot be turned off for this item and it cannot be made inactive.`);
          assert(!stocked || (v.costing === old.costing && v.inventoryAccountId === old.inventoryAccountId) , "The costing method and stock account cannot change once stock has moved.");
        }
        if (stocked !== old.stocked) {
          // Orders placed before the change: those already received were charged to the old account and must finish there.
          const pol = await tx.select({ l: purchaseOrderLines, s: purchaseOrders.status }).from(purchaseOrderLines).innerJoin(purchaseOrders, eq(purchaseOrders.id, purchaseOrderLines.poId)).where(and(eq(purchaseOrderLines.itemId, old.id), ne(purchaseOrders.status, "cancelled")));
          assert(!pol.some(({ l, s }) => (s !== "closed" && D(l.receivedQty).gt(0)) || !D(l.receivedQty).eq(l.billedQty)), "A purchase order for this item is partly received or not yet billed. Finish or close it first.");
          const move = pol.filter(({ s }) => s !== "closed").map(({ l }) => l.id), to = stocked ? inventoryAccountId! : v.expenseAccountId;
          assert(!move.length || to, "Choose the purchase account: open orders for this item will be charged to it.");
          if (move.length) await tx.update(purchaseOrderLines).set({ accountId: to! }).where(inArray(purchaseOrderLines.id, move));
          if (!stocked && v.expenseAccountId) { // drafts were written for the stock account
            const drafts = await tx.select({ id: apBillLines.id }).from(apBillLines).innerJoin(apBills, eq(apBills.id, apBillLines.billId)).where(and(eq(apBills.status, "draft"), eq(apBillLines.itemId, old.id), eq(apBillLines.accountId, old.inventoryAccountId!)));
            if (drafts.length) await tx.update(apBillLines).set({ accountId: v.expenseAccountId }).where(inArray(apBillLines.id, drafts.map((d) => d.id)));
          }
        }
        await tx.update(items).set(v).where(eq(items.id, old.id));
        await audit(tx, ctx, { entity: "item", entityId: old.id, action: "update", oldValues: old, newValues: { ...old, ...v } }); return old.id;
      }
      const [n] = await tx.insert(items).values({ ...v, companyId: ctx.companyId }).returning({ id: items.id });
      await audit(tx, ctx, { entity: "item", entityId: n.id, action: "create", newValues: v }); return n.id;
    });
  } catch (e) { translateDbError(e); }
}
