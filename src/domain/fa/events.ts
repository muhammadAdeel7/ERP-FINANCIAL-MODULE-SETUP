/**
 * What happens to an asset after it is bought (IAS 16 and IAS 36).
 *   Revaluation up     Dr asset; Cr 6420 as far as it undoes an earlier loss, the rest Cr 3080 surplus
 *   Revaluation down   Cr asset; Dr 3080 as far as there is surplus, the rest Dr 6420
 *   Impairment         Cr accumulated depreciation; Dr 3080 then 6420. Restoring it is the mirror, up to the loss taken
 * Afterwards the new book value is spread over the months that were left. Transfers, reclassification and splits move
 * cost and depreciation without changing the book value.
 */
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { assetCategories, faEvents, faUsage, fixedAssets, periods } from "@/db/schema";
import type { Tx } from "@/db/client";
import type { Ctx } from "../core/context";
import { assert } from "../core/errors";
import { audit } from "../core/audit";
import { nextNumber } from "../core/sequences";
import { requirePermission } from "../core/permissions";
import { addMonths, isDate, monthEnd } from "../core/dates";
import { inTx } from "../core/tx";
import { D, round2, sum, type Decimal } from "../money";
import { fiscalYearForDate } from "../gl/periods";
import { postSystemJournal, type JournalLineInput } from "../gl/journals";
import { signed } from "../inv/stock";

const SURPLUS = "3080", IMPAIRMENT = "6420", REASON = "Give a reason.";
type Asset = typeof fixedAssets.$inferSelect;
const months = (a: string, b: string) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7));
const min = (a: Decimal, b: Decimal) => (a.lt(b) ? a : b);

async function load(tx: Tx, ctx: Ctx, id: number, date: string) {
  assert(isDate(date), "Enter the date."); const [x] = await tx.select({ a: fixedAssets, c: assetCategories }).from(fixedAssets).innerJoin(assetCategories, eq(assetCategories.id, fixedAssets.categoryId)).where(and(eq(fixedAssets.id, id), eq(fixedAssets.companyId, ctx.companyId))); assert(x, "Asset not found.", "not_found");
  assert(x.a.status !== "retired", "This asset has been retired."); assert(date >= x.a.inServiceDate, "The date is before the asset came into service."); const [last] = await tx.select({ d: sql<string | null>`max(${faEvents.eventDate})` }).from(faEvents).where(eq(faEvents.assetId, id)); assert(!last.d || date >= last.d, `The last change to this asset was on ${last.d}. Choose that date or later.`); return x;
}
/** Book value is only known when depreciation is up to date, and must not run past the change. */
function upToDate(a: Asset, date: string) {
  if (a.method === "none" || a.status === "fully_depreciated") return; const before = monthEnd(addMonths(`${date.slice(0, 7)}-01`, -1));
  if (a.inServiceDate.slice(0, 7) < date.slice(0, 7)) assert(a.deprThrough && a.deprThrough >= before, `Run depreciation up to ${before} first.`); assert(!a.deprThrough || a.deprThrough <= monthEnd(date), `Depreciation has already been charged to ${a.deprThrough}. Choose a later date.`);
}
const past = async (tx: Tx, id: number) => { const es = await tx.select().from(faEvents).where(eq(faEvents.assetId, id)); return { surplus: sum(es.map((e) => e.surplusChange)), loss: sum(es.map((e) => e.lossChange)) }; };
function remaining(a: Asset) { if (a.method !== "straight_line") return null; const used = a.deprThrough ? months(a.inServiceDate, a.deprThrough) + 1 : 0; return Math.max(1, a.lifeMonths! - used); }

async function revalueBy(ctx: Ctx, id: number, i: { date: string; newValue: string; reason: string }, kind: "revalue" | "impair" | "restore") {
  requirePermission(ctx, "fa.manage"); assert(i.reason?.trim(), REASON); const target = round2(i.newValue || 0); assert(target.gte(0), "The value cannot be negative.");
  return inTx(ctx, async (tx) => {
    const { a, c } = await load(tx, ctx, id, i.date); upToDate(a, i.date); const nbv = D(a.cost).minus(a.accumulatedDepr), change = target.minus(nbv), had = await past(tx, id); assert(!change.isZero(), "That is already the book value."); assert(target.gte(a.residualValue), "The value cannot be below the residual value.");
    if (kind === "impair") assert(change.lt(0), "An impairment lowers the value. Use revaluation to raise it."); if (kind === "restore") { assert(change.gt(0), "Restoring an impairment raises the value."); assert(change.lte(had.loss), `Only Rs ${had.loss.toFixed(2)} of earlier losses can be restored.`); }
    // Losses first undo surplus on the same asset; gains first undo losses already charged.
    const toLoss = change.gt(0) ? min(change, had.loss).neg() : change.neg().minus(min(change.neg(), had.surplus)), toSurplus = change.plus(toLoss), viaDepreciation = kind !== "revalue" && !!c.accumAccountId, seg = { departmentId: a.departmentId, locationId: a.locationId, description: `${a.number} ${a.description}` };
    const j = await postSystemJournal(tx, ctx, { source: "fa", journalDate: i.date, description: `${{ revalue: "Revaluation", impair: "Impairment", restore: "Impairment restored" }[kind]} of ${a.number}: ${i.reason.trim()}`, sourceDocType: "fa_event", sourceDocId: id, sourceDocNo: a.number, lines: [signed(viaDepreciation ? c.accumAccountId! : c.assetAccountId, change, seg), signed(SURPLUS, toSurplus.neg(), seg), signed(IMPAIRMENT, toLoss, seg)] });
    const cost = viaDepreciation ? D(0) : change, depr = viaDepreciation ? change.neg() : D(0), left = remaining(a);
    await tx.insert(faEvents).values({ assetId: id, kind, eventDate: i.date, costChange: cost.toFixed(2), deprChange: depr.toFixed(2), surplusChange: toSurplus.toFixed(2), lossChange: toLoss.toFixed(2), note: i.reason.trim(), journalId: j.id, createdBy: ctx.userId });
    await tx.update(fixedAssets).set({ cost: D(a.cost).plus(cost).toFixed(2), accumulatedDepr: D(a.accumulatedDepr).plus(depr).toFixed(2), ...(left ? { rebaseNbv: target.toFixed(2), rebaseMonths: left } : {}), status: a.method !== "none" && target.lte(a.residualValue) ? "fully_depreciated" : "active" }).where(eq(fixedAssets.id, id));
    await audit(tx, ctx, { entity: "fixed_asset", entityId: id, action: kind, oldValues: { bookValue: nbv.toFixed(2) }, newValues: { number: a.number, bookValue: target.toFixed(2) }, reason: i.reason }); return j.id;
  });
}
export const revalue = (ctx: Ctx, id: number, i: { date: string; newValue: string; reason: string }) => revalueBy(ctx, id, i, "revalue");
export const impair = (ctx: Ctx, id: number, i: { date: string; newValue: string; reason: string }) => revalueBy(ctx, id, i, "impair");
export const restoreImpairment = (ctx: Ctx, id: number, i: { date: string; newValue: string; reason: string }) => revalueBy(ctx, id, i, "restore");

export async function transfer(ctx: Ctx, id: number, i: { date: string; departmentId?: number | null; locationId?: number | null; custodian?: string | null; reason: string }) {
  requirePermission(ctx, "fa.manage"); assert(i.reason?.trim(), REASON);
  await inTx(ctx, async (tx) => {
    const { a, c } = await load(tx, ctx, id, i.date), to = { departmentId: i.departmentId ?? null, locationId: i.locationId ?? null }, from = { departmentId: a.departmentId, locationId: a.locationId }, moved = to.departmentId !== from.departmentId || to.locationId !== from.locationId; assert(moved || (i.custodian?.trim() || null) !== a.custodian, "Nothing has changed.");
    const text = { description: `${a.number} ${a.description}` }, depr = D(a.accumulatedDepr), lines: JournalLineInput[] = [signed(c.assetAccountId, D(a.cost), { ...to, ...text }), signed(c.assetAccountId, D(a.cost).neg(), { ...from, ...text }), ...(depr.gt(0) ? [signed(c.accumAccountId!, depr.neg(), { ...to, ...text }), signed(c.accumAccountId!, depr, { ...from, ...text })] : [])];
    const j = moved ? await postSystemJournal(tx, ctx, { source: "fa", journalDate: i.date, description: `Transfer of ${a.number}: ${i.reason.trim()}`, sourceDocType: "fa_event", sourceDocId: id, sourceDocNo: a.number, lines }) : null, v = { ...to, custodian: i.custodian?.trim() || null };
    await tx.insert(faEvents).values({ assetId: id, kind: "transfer", eventDate: i.date, note: i.reason.trim(), journalId: j?.id ?? null, createdBy: ctx.userId }); await tx.update(fixedAssets).set(v).where(eq(fixedAssets.id, id)); await audit(tx, ctx, { entity: "fixed_asset", entityId: id, action: "move", oldValues: { ...from, custodian: a.custodian }, newValues: { number: a.number, ...v }, reason: i.reason });
  });
}

/** Move an asset to another category. Its own method and life stay as they are. */
export async function reclassify(ctx: Ctx, id: number, i: { date: string; categoryId: number; reason: string }) {
  requirePermission(ctx, "fa.manage"); assert(i.reason?.trim(), REASON);
  await inTx(ctx, async (tx) => {
    const { a, c } = await load(tx, ctx, id, i.date), [to] = await tx.select().from(assetCategories).where(and(eq(assetCategories.id, i.categoryId), eq(assetCategories.companyId, ctx.companyId), eq(assetCategories.isActive, true))); assert(to && to.id !== c.id, "Choose a different category."); const depr = D(a.accumulatedDepr); assert((a.method === "none") === (to.method === "none"), "A depreciating asset can only move to a category that depreciates."); assert(depr.isZero() || to.accumAccountId, "The new category has no accumulated depreciation account.");
    const seg = { departmentId: a.departmentId, locationId: a.locationId, description: `${a.number} ${a.description}` }, lines = [...(to.assetAccountId === c.assetAccountId ? [] : [signed(to.assetAccountId, D(a.cost), seg), signed(c.assetAccountId, D(a.cost).neg(), seg)]), ...(depr.isZero() || to.accumAccountId === c.accumAccountId ? [] : [signed(to.accumAccountId!, depr.neg(), seg), signed(c.accumAccountId!, depr, seg)])];
    const j = lines.length ? await postSystemJournal(tx, ctx, { source: "fa", journalDate: i.date, description: `Reclassify ${a.number} to ${to.name}: ${i.reason.trim()}`, sourceDocType: "fa_event", sourceDocId: id, sourceDocNo: a.number, lines }) : null;
    await tx.insert(faEvents).values({ assetId: id, kind: "reclass", eventDate: i.date, note: i.reason.trim(), journalId: j?.id ?? null, createdBy: ctx.userId }); await tx.update(fixedAssets).set({ categoryId: to.id }).where(eq(fixedAssets.id, id)); await audit(tx, ctx, { entity: "fixed_asset", entityId: id, action: "reclassify", oldValues: { category: c.name }, newValues: { number: a.number, category: to.name }, reason: i.reason });
  });
}

/** Split off part of an asset (by cost) into one of its own, for example before selling part of it. Nothing is posted: the accounts are the same. */
export async function split(ctx: Ctx, id: number, i: { date: string; cost: string; description: string; tagNo?: string | null }) {
  requirePermission(ctx, "fa.manage"); assert(i.description?.trim(), "Describe the part."); const part = round2(i.cost || 0);
  return inTx(ctx, async (tx) => {
    const { a } = await load(tx, ctx, id, i.date); upToDate(a, i.date); assert(part.gt(0) && part.lt(a.cost), "The part's cost must be less than the asset's cost."); const had = await past(tx, id); assert(had.surplus.isZero() && had.loss.isZero(), "An asset that has been revalued or impaired cannot be split.");
    const f = part.div(a.cost), depr = round2(D(a.accumulatedDepr).times(f)), residual = round2(D(a.residualValue).times(f)), number = await nextNumber(tx, ctx.companyId, "fa_asset", (await fiscalYearForDate(tx, ctx.companyId, i.date)).taxYear);
    const { id: _id, createdAt: _c, apBillLineId: _l, ...copy } = a, [n] = await tx.insert(fixedAssets).values({ ...copy, number, description: i.description.trim(), tagNo: i.tagNo?.trim() || null, serialNo: null, cost: part.toFixed(2), accumulatedDepr: depr.toFixed(2), residualValue: residual.toFixed(2), unitsTotal: a.unitsTotal ? D(a.unitsTotal).times(f).toFixed(4) : null, createdBy: ctx.userId }).returning();
    await tx.update(fixedAssets).set({ cost: D(a.cost).minus(part).toFixed(2), accumulatedDepr: D(a.accumulatedDepr).minus(depr).toFixed(2), residualValue: D(a.residualValue).minus(residual).toFixed(2), unitsTotal: a.unitsTotal ? D(a.unitsTotal).times(D(1).minus(f)).toFixed(4) : null }).where(eq(fixedAssets.id, id));
    await tx.insert(faEvents).values([{ assetId: id, kind: "split", eventDate: i.date, costChange: part.neg().toFixed(2), deprChange: depr.neg().toFixed(2), note: `Part moved to ${number}`, createdBy: ctx.userId }, { assetId: n.id, kind: "split", eventDate: i.date, costChange: part.toFixed(2), deprChange: depr.toFixed(2), note: `Split from ${a.number}`, createdBy: ctx.userId }]);
    await audit(tx, ctx, { entity: "fixed_asset", entityId: id, action: "split", oldValues: { cost: a.cost }, newValues: { number: a.number, cost: D(a.cost).minus(part).toFixed(2), newAsset: number } }); await audit(tx, ctx, { entity: "fixed_asset", entityId: n.id, action: "create", newValues: { number, cost: n.cost, from: a.number } }); return n.id;
  });
}

/** Output for a month, for assets depreciated by use. */
export async function recordUsage(ctx: Ctx, id: number, periodId: number, units: string) {
  requirePermission(ctx, "fa.manage"); const n = D(units || 0); assert(n.gte(0), "Output cannot be negative.");
  await inTx(ctx, async (tx) => {
    const [a] = await tx.select().from(fixedAssets).where(and(eq(fixedAssets.id, id), eq(fixedAssets.companyId, ctx.companyId))), [p] = await tx.select().from(periods).where(and(eq(periods.id, periodId), eq(periods.companyId, ctx.companyId))); assert(a && p, "Asset or period not found."); assert(a.method === "units", "This asset is not depreciated by use."); assert(!a.deprThrough || a.deprThrough < p.endDate, `Depreciation for ${p.name} has already been charged.`);
    await tx.insert(faUsage).values({ assetId: id, periodId, units: n.toFixed(4) }).onConflictDoUpdate({ target: [faUsage.assetId, faUsage.periodId], set: { units: n.toFixed(4) } }); await audit(tx, ctx, { entity: "fixed_asset", entityId: id, action: "usage", newValues: { number: a.number, period: p.name, units: n.toString() } });
  });
}
export const eventsOf = (ctx: Ctx, id: number) => ctx.db.select({ e: faEvents }).from(faEvents).innerJoin(fixedAssets, eq(fixedAssets.id, faEvents.assetId)).where(and(eq(faEvents.assetId, id), eq(fixedAssets.companyId, ctx.companyId))).orderBy(asc(faEvents.id));
export const usageOf = (ctx: Ctx, id: number) => ctx.db.select({ period: periods.name, units: faUsage.units }).from(faUsage).innerJoin(periods, eq(periods.id, faUsage.periodId)).where(and(eq(faUsage.assetId, id), eq(periods.companyId, ctx.companyId))).orderBy(asc(periods.startDate));

/** Opening, additions, changes, disposals and closing by category between two dates (IAS 16.73). */
export async function movements(ctx: Ctx, from: string, to: string) {
  const rows = await ctx.db.select({ a: fixedAssets, c: assetCategories, bill: sql<string | null>`(select bill_date from ap_bills where id = ${fixedAssets.apBillId})` }).from(fixedAssets).innerJoin(assetCategories, eq(assetCategories.id, fixedAssets.categoryId)).where(eq(fixedAssets.companyId, ctx.companyId)), es = rows.length ? await ctx.db.select().from(faEvents).where(inArray(faEvents.assetId, rows.map((r) => r.a.id))) : [];
  const dep = (await ctx.db.execute(sql`select d.asset_id, p.end_date, d.amount from fa_depreciation d join periods p on p.id = d.period_id where p.company_id = ${ctx.companyId}`)) as unknown as { rows: { asset_id: number; end_date: string | Date; amount: string }[] }, day = (d: string | Date) => (typeof d === "string" ? d.slice(0, 10) : d.toISOString().slice(0, 10)), deps = dep.rows.map((d) => ({ id: Number(d.asset_id), end: day(d.end_date), amount: d.amount }));
  const cats = new Map<string, { name: string; opening: Decimal; additions: Decimal; changes: Decimal; disposals: Decimal; closing: Decimal; deprOpening: Decimal; charge: Decimal; deprChanges: Decimal; deprDisposals: Decimal; deprClosing: Decimal }>(), zero = () => D(0);
  for (const { a, c, bill } of rows) {
    const r = cats.get(c.code) ?? { name: c.name, opening: zero(), additions: zero(), changes: zero(), disposals: zero(), closing: zero(), deprOpening: zero(), charge: zero(), deprChanges: zero(), deprDisposals: zero(), deprClosing: zero() }; cats.set(c.code, r);
    const mine = es.filter((e) => e.assetId === a.id), added = bill ? day(bill) : a.inServiceDate, costAt = (d: string) => (added > d ? D(0) : D(a.cost).minus(sum(mine.filter((e) => e.eventDate > d).map((e) => e.costChange)))), deprAt = (d: string) => sum(deps.filter((x) => x.id === a.id && x.end <= d).map((x) => x.amount)).plus(sum(mine.filter((e) => e.eventDate <= d).map((e) => e.deprChange)));
    const before = new Date(Date.parse(from) - 86400000).toISOString().slice(0, 10), gone = a.status === "retired" ? a.retiredOn! : "9999-12-31"; if (gone <= before || added > to) continue; const o = costAt(before), changed = sum(mine.filter((e) => e.eventDate >= from && e.eventDate <= to).map((e) => e.costChange)), dChanged = sum(mine.filter((e) => e.eventDate >= from && e.eventDate <= to).map((e) => e.deprChange)), dO = added <= before ? deprAt(before) : D(0), charge = deprAt(to).minus(dO).minus(dChanged);
    r.opening = r.opening.plus(o); r.changes = r.changes.plus(changed); r.additions = r.additions.plus(costAt(to).minus(o).minus(changed)); r.deprOpening = r.deprOpening.plus(dO); r.charge = r.charge.plus(charge); r.deprChanges = r.deprChanges.plus(dChanged);
    if (gone <= to) { r.disposals = r.disposals.plus(costAt(to)); r.deprDisposals = r.deprDisposals.plus(deprAt(to)); } else { r.closing = r.closing.plus(costAt(to)); r.deprClosing = r.deprClosing.plus(deprAt(to)); }
  }
  return [...cats.values()].map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === "string" ? v : v.toFixed(2)])) as Record<keyof typeof r, string>);
}
