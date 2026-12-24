/**
 * Manufacturing. Work in process (1310) always equals what has been charged to open work orders:
 *   materials  Dr 1310, Cr stock at actual cost        labour and overhead  Dr 1310, Cr 5020 and 5030 (absorbed)
 *   output     Dr finished goods, Cr 1310 in proportion to what is made; normal scrap is carried by the good units
 *   closing    anything left over goes to 5050 variances
 * Standard cost comes from the bill of materials, and the variance report explains actual cost against it.
 */
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { bomLines, boms, items, locations, workOrderEntries, workOrders } from "@/db/schema";
import type { Tx } from "@/db/client";
import type { Ctx } from "../core/context";
import { assert } from "../core/errors";
import { audit } from "../core/audit";
import { nextNumber } from "../core/sequences";
import { requirePermission } from "../core/permissions";
import { isDate } from "../core/dates";
import { inTx } from "../core/tx";
import { D, round2, sum } from "../money";
import { fiscalYearForDate } from "../gl/periods";
import { postSystemJournal } from "../gl/journals";
import { VARIANCE, isStocked, linkJournal, lockItem, signed, stockIn, stockOut, type DocRef } from "./stock";

const WIP = "1310", LABOUR = "5020", OVERHEAD = "5030";
type Order = typeof workOrders.$inferSelect;

export async function saveBom(ctx: Ctx, i: { itemId: number; outputQty: string; labourHours?: string; labourRate?: string; overheadRate?: string; lines: { itemId: number; quantity: string; scrapPercent?: string; standardCost?: string }[] }) {
  requirePermission(ctx, "mfg.manage"); const ls = i.lines.filter((l) => l.itemId);
  assert(D(i.outputQty || 0).gt(0), "Enter how many units one batch makes."); assert(ls.length, "Add at least one material."); assert(new Set(ls.map((l) => l.itemId)).size === ls.length, "Each material can be listed once."); assert(!ls.some((l) => l.itemId === i.itemId), "An item cannot be made from itself.");
  assert(ls.every((l) => D(l.quantity || 0).gt(0) && D(l.scrapPercent || 0).gte(0) && D(l.standardCost || 0).gte(0)), "Quantities must be above zero, and scrap and cost cannot be negative."); assert([i.labourHours, i.labourRate, i.overheadRate].every((x) => D(x || 0).gte(0)), "Labour and overhead cannot be negative.");
  return inTx(ctx, async (tx) => {
    const all = await tx.select().from(items).where(eq(items.companyId, ctx.companyId)), of = (id: number) => all.find((x) => x.id === id); assert(isStocked(of(i.itemId)), "The finished item must be kept in stock."); for (const l of ls) assert(isStocked(of(l.itemId)), `${of(l.itemId)?.name ?? "A material"} is not kept in stock.`);
    // Making A from B, and B from A, would never end.
    const live = await tx.select({ out: boms.itemId, part: bomLines.itemId }).from(bomLines).innerJoin(boms, eq(boms.id, bomLines.bomId)).where(and(eq(boms.companyId, ctx.companyId), eq(boms.isActive, true)));
    const seen = new Set<number>(), todo = ls.map((l) => l.itemId); while (todo.length) { const x = todo.pop()!; assert(x !== i.itemId, "One of these materials is itself made from this item."); if (!seen.has(x)) { seen.add(x); todo.push(...live.filter((b) => b.out === x).map((b) => b.part)); } }
    const [m] = await tx.select({ v: sql<number>`coalesce(max(${boms.version}), 0)::int` }).from(boms).where(and(eq(boms.companyId, ctx.companyId), eq(boms.itemId, i.itemId)));
    await tx.update(boms).set({ isActive: false }).where(and(eq(boms.companyId, ctx.companyId), eq(boms.itemId, i.itemId)));
    const [b] = await tx.insert(boms).values({ companyId: ctx.companyId, itemId: i.itemId, version: m.v + 1, outputQty: D(i.outputQty).toFixed(4), labourHours: D(i.labourHours || 0).toFixed(4), labourRate: round2(i.labourRate || 0).toFixed(2), overheadRate: round2(i.overheadRate || 0).toFixed(2), createdBy: ctx.userId }).returning();
    await tx.insert(bomLines).values(ls.map((l) => ({ bomId: b.id, itemId: l.itemId, quantity: D(l.quantity).toFixed(4), scrapPercent: D(l.scrapPercent || 0).toFixed(4), standardCost: D(l.standardCost || 0).toFixed(4) })));
    await audit(tx, ctx, { entity: "bom", entityId: b.id, action: m.v ? "new_version" : "create", newValues: { name: of(i.itemId)!.name, version: b.version, lines: ls.length } }); return b.id;
  });
}

/** Standard cost of one unit. A material with no cost of its own, but its own bill of materials, is rolled up from that. */
export async function standardCost(tx: Tx, companyId: number, bomId: number, depth = 0): Promise<{ material: string; labour: string; overhead: string; unit: string; parts: { itemId: number; perUnit: string; cost: string }[] }> {
  assert(depth < 20, "The bills of materials are nested too deeply."); const [b] = await tx.select().from(boms).where(and(eq(boms.id, bomId), eq(boms.companyId, companyId))); assert(b, "Bill of materials not found.", "not_found");
  const parts = []; for (const l of await tx.select().from(bomLines).where(eq(bomLines.bomId, bomId)).orderBy(asc(bomLines.id))) {
    let cost = D(l.standardCost); if (cost.isZero()) { const [own] = await tx.select().from(boms).where(and(eq(boms.companyId, companyId), eq(boms.itemId, l.itemId), eq(boms.isActive, true))); if (own) cost = D((await standardCost(tx, companyId, own.id, depth + 1)).unit); }
    parts.push({ itemId: l.itemId, perUnit: D(l.quantity).times(D(1).plus(D(l.scrapPercent).div(100))).div(b.outputQty).toFixed(6), cost: cost.toFixed(4) });
  }
  const material = sum(parts.map((p) => D(p.perUnit).times(p.cost))), labour = D(b.labourHours).times(b.labourRate).div(b.outputQty), overhead = D(b.labourHours).times(b.overheadRate).div(b.outputQty);
  return { material: material.toFixed(4), labour: labour.toFixed(4), overhead: overhead.toFixed(4), unit: material.plus(labour).plus(overhead).toFixed(4), parts };
}
export async function listBoms(ctx: Ctx) {
  const rows = await ctx.db.select({ b: boms, item: items.name, code: items.code }).from(boms).innerJoin(items, eq(items.id, boms.itemId)).where(and(eq(boms.companyId, ctx.companyId), eq(boms.isActive, true))).orderBy(asc(items.code)), lines = rows.length ? await ctx.db.select({ l: bomLines, item: items.name, code: items.code }).from(bomLines).innerJoin(items, eq(items.id, bomLines.itemId)).where(inArray(bomLines.bomId, rows.map((r) => r.b.id))) : [];
  return Promise.all(rows.map(async (r) => ({ ...r, std: await standardCost(ctx.db, ctx.companyId, r.b.id), lines: lines.filter((l) => l.l.bomId === r.b.id) })));
}

export async function createWorkOrder(ctx: Ctx, i: { bomId: number; locationId: number; orderDate: string; dueDate?: string | null; quantity: string }) {
  requirePermission(ctx, "mfg.manage"); assert(isDate(i.orderDate), "Enter the order date."); assert(D(i.quantity || 0).gt(0), "Enter how many to make.");
  return inTx(ctx, async (tx) => {
    const [b] = await tx.select().from(boms).where(and(eq(boms.id, i.bomId), eq(boms.companyId, ctx.companyId), eq(boms.isActive, true))); assert(b, "Choose an item with a current bill of materials."); const [l] = await tx.select().from(locations).where(and(eq(locations.id, i.locationId), eq(locations.companyId, ctx.companyId))); assert(l, "Choose where it is made.");
    const number = await nextNumber(tx, ctx.companyId, "work_order", (await fiscalYearForDate(tx, ctx.companyId, i.orderDate)).taxYear);
    const [w] = await tx.insert(workOrders).values({ companyId: ctx.companyId, number, bomId: b.id, itemId: b.itemId, locationId: l.id, orderDate: i.orderDate, dueDate: i.dueDate || null, plannedQty: D(i.quantity).toFixed(4), createdBy: ctx.userId }).returning(); await audit(tx, ctx, { entity: "work_order", entityId: w.id, action: "create", newValues: { number, quantity: w.plannedQty } }); return w.id;
  });
}

async function load(tx: Tx, ctx: Ctx, id: number, open = true) { const [w] = await tx.select().from(workOrders).where(and(eq(workOrders.id, id), eq(workOrders.companyId, ctx.companyId))).for("update"); assert(w, "Work order not found.", "not_found"); if (open) assert(w.status === "open", `Work order ${w.number} is ${w.status}.`); return w; }
const entriesOf = (tx: Tx, id: number) => tx.select().from(workOrderEntries).where(eq(workOrderEntries.workOrderId, id)).orderBy(asc(workOrderEntries.id));
const inProcess = async (tx: Tx, id: number) => sum((await entriesOf(tx, id)).map((e) => e.amount));
const ref = (w: Order): DocRef => ({ docType: "work_order", docId: w.id, docNo: w.number });
const head = (w: Order, date: string, text: string) => ({ journalDate: date, source: "stock" as const, description: `${w.number}: ${text}`, sourceDocType: "work_order", sourceDocId: w.id, sourceDocNo: w.number });
const notBefore = (w: Order, date: string) => assert(isDate(date) && date >= w.orderDate, "Enter a date on or after the order date.");

export async function issueMaterials(ctx: Ctx, id: number, date: string, lines: { itemId: number; quantity: string }[]) {
  requirePermission(ctx, "mfg.manage"); const use = lines.filter((l) => l.itemId && D(l.quantity || 0).gt(0)); assert(use.length, "Enter the quantity used of at least one material.");
  await inTx(ctx, async (tx) => {
    const w = await load(tx, ctx, id), out = []; notBefore(w, date); const allowed = await tx.select().from(bomLines).where(eq(bomLines.bomId, w.bomId));
    for (const l of use) {
      assert(allowed.some((a) => a.itemId === l.itemId), "That material is not in the bill of materials."); const item = await lockItem(tx, ctx, l.itemId), { value } = await stockOut(tx, ctx, { item, locationId: w.locationId, date, kind: "production_use", doc: ref(w), qty: D(l.quantity) }); out.push({ item, quantity: D(l.quantity), value });
    }
    const total = sum(out.map((o) => o.value)), seg = { locationId: w.locationId };
    const j = total.gt(0) ? await postSystemJournal(tx, ctx, { ...head(w, date, "materials used"), lines: [signed(WIP, total, seg), ...out.filter((o) => !o.value.isZero()).map((o) => signed(o.item.inventoryAccountId, o.value.neg(), { ...seg, description: o.item.name }))] }) : null; if (j) await linkJournal(tx, ref(w), j.id);
    await tx.insert(workOrderEntries).values(out.map((o) => ({ workOrderId: id, kind: "material", entryDate: date, itemId: o.item.id, quantity: o.quantity.toFixed(4), amount: o.value.toFixed(2), journalId: j?.id ?? null, createdBy: ctx.userId }))); await audit(tx, ctx, { entity: "work_order", entityId: id, action: "issue", newValues: { number: w.number, amount: total.toFixed(2) } });
  });
}

/** Hours worked, at the bill of materials' overhead rate and the actual hourly pay. */
export async function addLabour(ctx: Ctx, id: number, i: { date: string; hours: string; rate?: string }) {
  requirePermission(ctx, "mfg.manage"); const hours = D(i.hours || 0); assert(hours.gt(0), "Enter the hours worked.");
  await inTx(ctx, async (tx) => {
    const w = await load(tx, ctx, id); notBefore(w, i.date); const [b] = await tx.select().from(boms).where(eq(boms.id, w.bomId)), labour = round2(hours.times(i.rate || b.labourRate)), overhead = round2(hours.times(b.overheadRate)), total = labour.plus(overhead); assert(total.gt(0), "Enter an hourly rate, or set one on the bill of materials.");
    const seg = { locationId: w.locationId }, j = await postSystemJournal(tx, ctx, { ...head(w, i.date, "labour and overhead"), lines: [signed(WIP, total, seg), signed(LABOUR, labour.neg(), { ...seg, description: "Labour absorbed" }), signed(OVERHEAD, overhead.neg(), { ...seg, description: "Overhead absorbed" })] });
    await tx.insert(workOrderEntries).values({ workOrderId: id, kind: "labour", entryDate: i.date, quantity: hours.toFixed(4), amount: total.toFixed(2), labour: labour.toFixed(2), overhead: overhead.toFixed(2), journalId: j.id, createdBy: ctx.userId }); await audit(tx, ctx, { entity: "work_order", entityId: id, action: "labour", newValues: { number: w.number, hours: hours.toString(), amount: total.toFixed(2) } });
  });
}

export async function receiveOutput(ctx: Ctx, id: number, i: { date: string; good: string; scrapped?: string }) {
  requirePermission(ctx, "mfg.manage"); const good = D(i.good || 0), scrapped = D(i.scrapped || 0); assert(good.gt(0) && scrapped.gte(0), "Enter how many good units were made.");
  await inTx(ctx, async (tx) => {
    const w = await load(tx, ctx, id); notBefore(w, i.date); const left = D(w.plannedQty).minus(w.producedQty).minus(w.scrappedQty), made = good.plus(scrapped), wip = await inProcess(tx, id); assert(wip.gt(0), "Record the materials and labour used before receiving finished goods."); assert(made.lte(left), `Only ${left.toString()} of this order is still to be made.`);
    const value = made.eq(left) ? wip : round2(wip.times(made).div(left)), item = await lockItem(tx, ctx, w.itemId); await stockIn(tx, ctx, { item, locationId: w.locationId, date: i.date, kind: "production", doc: ref(w), qty: good, value });
    const seg = { locationId: w.locationId }, j = await postSystemJournal(tx, ctx, { ...head(w, i.date, `${good.toString()} made`), lines: [signed(item.inventoryAccountId, value, { ...seg, description: item.name }), signed(WIP, value.neg(), seg)] }); await linkJournal(tx, ref(w), j.id);
    await tx.insert(workOrderEntries).values({ workOrderId: id, kind: "output", entryDate: i.date, itemId: w.itemId, quantity: good.toFixed(4), amount: value.neg().toFixed(2), journalId: j.id, createdBy: ctx.userId });
    await tx.update(workOrders).set({ producedQty: D(w.producedQty).plus(good).toFixed(4), scrappedQty: D(w.scrappedQty).plus(scrapped).toFixed(4) }).where(eq(workOrders.id, id)); await audit(tx, ctx, { entity: "work_order", entityId: id, action: "output", newValues: { number: w.number, good: good.toString(), scrapped: scrapped.toString(), amount: value.toFixed(2) } });
  });
}

/** Finish the order: whatever is still in process is a variance. An order with nothing on it is simply cancelled. */
export async function completeWorkOrder(ctx: Ctx, id: number, date: string) {
  requirePermission(ctx, "mfg.manage");
  await inTx(ctx, async (tx) => {
    const w = await load(tx, ctx, id); notBefore(w, date); const es = await entriesOf(tx, id), wip = sum(es.map((e) => e.amount)); assert(!es.some((e) => e.entryDate > date), "There are entries on this order after that date.");
    if (!wip.isZero()) { const seg = { locationId: w.locationId, description: "Left in process when the order was completed" }, j = await postSystemJournal(tx, ctx, { ...head(w, date, "variance"), lines: [signed(VARIANCE, wip, seg), signed(WIP, wip.neg(), seg)] }); await tx.insert(workOrderEntries).values({ workOrderId: id, kind: "variance", entryDate: date, amount: wip.neg().toFixed(2), journalId: j.id, createdBy: ctx.userId }); }
    await tx.update(workOrders).set({ status: es.length ? "completed" : "cancelled", completedOn: date }).where(eq(workOrders.id, id)); await audit(tx, ctx, { entity: "work_order", entityId: id, action: es.length ? "close" : "cancel", newValues: { number: w.number, variance: wip.toFixed(2) } });
  });
}

export const listWorkOrders = (ctx: Ctx) => ctx.db.select({ w: workOrders, item: items.name, location: locations.code, wip: sql<string>`(select coalesce(sum(${workOrderEntries.amount}), 0) from ${workOrderEntries} where ${workOrderEntries.workOrderId} = ${workOrders.id})` }).from(workOrders).innerJoin(items, eq(items.id, workOrders.itemId)).innerJoin(locations, eq(locations.id, workOrders.locationId)).where(eq(workOrders.companyId, ctx.companyId)).orderBy(desc(workOrders.id));

export async function getWorkOrder(ctx: Ctx, id: number) {
  const [x] = await ctx.db.select({ w: workOrders, b: boms, item: items.name, location: locations.name }).from(workOrders).innerJoin(boms, eq(boms.id, workOrders.bomId)).innerJoin(items, eq(items.id, workOrders.itemId)).innerJoin(locations, eq(locations.id, workOrders.locationId)).where(and(eq(workOrders.id, id), eq(workOrders.companyId, ctx.companyId))); if (!x) return null;
  const { w, b } = x, std = await standardCost(ctx.db, ctx.companyId, w.bomId), entries = await entriesOf(ctx.db, id), names = new Map((await ctx.db.select({ id: items.id, name: items.name }).from(items).where(eq(items.companyId, ctx.companyId))).map((i) => [i.id, i.name]));
  const made = D(w.producedQty).plus(w.scrappedQty), mats = entries.filter((e) => e.kind === "material"), lab = entries.filter((e) => e.kind === "labour"), hours = sum(lab.map((e) => e.quantity)), stdHours = D(b.labourHours).div(b.outputQty).times(made);
  const materials = std.parts.map((p) => { const mine = mats.filter((m) => m.itemId === p.itemId), used = sum(mine.map((m) => m.quantity)), actual = sum(mine.map((m) => m.amount)), should = D(p.perUnit).times(made); return { itemId: p.itemId, name: names.get(p.itemId)!, plan: D(p.perUnit).times(w.plannedQty).toDecimalPlaces(4).toString(), used: used.toString(), actual: actual.toFixed(2), price: round2(actual.minus(used.times(p.cost))).toFixed(2), usage: round2(used.minus(should).times(p.cost)).toFixed(2) }; });
  // Positive = cost more than standard.
  const variances = [["Material price", sum(materials.map((m) => m.price))], ["Material usage", sum(materials.map((m) => m.usage))], ["Labour rate", round2(sum(lab.map((e) => e.labour)).minus(hours.times(b.labourRate)))], ["Labour efficiency", round2(hours.minus(stdHours).times(b.labourRate))], ["Overhead efficiency", round2(hours.minus(stdHours).times(b.overheadRate))]] as const;
  const actual = sum([...mats, ...lab].map((e) => e.amount)), standard = round2(made.times(std.unit));
  return { ...x, std, entries: entries.map((e) => ({ ...e, item: e.itemId ? names.get(e.itemId) : null })), materials, wip: sum(entries.map((e) => e.amount)).toFixed(2), left: D(w.plannedQty).minus(made).toString(), actual: actual.toFixed(2), standard: standard.toFixed(2), variance: actual.minus(standard).toFixed(2), variances: variances.map(([label, v]) => ({ label, amount: v.toFixed(2) })) };
}
