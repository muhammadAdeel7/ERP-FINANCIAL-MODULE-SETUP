/**
 * Revenue from contracts (IFRS 15): the price is shared over what was promised in proportion to stand-alone prices, and
 * each promise is recognised as it is met. Bills on a contract credit 2030 Advances from customers; recognition moves the
 * earned part from there to revenue, so the balance is what has been billed but not earned (or the reverse).
 */
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { accounts, arInvoiceLines, arInvoices, parties, projects, revContracts, revEntries, revObligations } from "@/db/schema";
import type { Tx } from "@/db/client";
import type { Ctx } from "../core/context";
import { assert } from "../core/errors";
import { audit } from "../core/audit";
import { nextNumber } from "../core/sequences";
import { requirePermission } from "../core/permissions";
import { SYS, accountByCode, getParty } from "../core/lookup";
import { daysBetween, isDate } from "../core/dates";
import { inTx, within } from "../core/tx";
import { D, round2, sum, type Decimal } from "../money";
import { fiscalYearForDate } from "../gl/periods";
import { postSystemJournal } from "../gl/journals";
import { signed } from "../inv/stock";
import { createInvoice } from "./invoices";
import { projectReport } from "../projects";

export const METHODS = { time: "Evenly over time", milestone: "Milestones (percent typed in)", cost: "Cost spent on the project", usage: "Usage (percent typed in)" } as const;
type Obligation = typeof revObligations.$inferSelect;
export type ObligationInput = { description: string; method: string; standalonePrice: string; revenueAccountId: number; startDate?: string | null; endDate?: string | null };

async function load(tx: Tx, ctx: Ctx, id: number) { const [c] = await tx.select().from(revContracts).where(and(eq(revContracts.id, id), eq(revContracts.companyId, ctx.companyId))).for("update"); assert(c, "Contract not found.", "not_found"); return c; }
const promises = (tx: Tx, id: number) => tx.select().from(revObligations).where(eq(revObligations.contractId, id)).orderBy(asc(revObligations.id));
function share(price: Decimal, alone: string[]) { const total = sum(alone); let left = price; return alone.map((a, i) => { const v = i === alone.length - 1 ? left : round2(price.times(a).div(total)); left = left.minus(v); return v; }); }

export async function createContract(ctx: Ctx, i: { name: string; customerId: number; projectId?: number | null; startDate: string; endDate: string; price: string; obligations: ObligationInput[] }) {
  requirePermission(ctx, "revenue.manage"); const os = i.obligations.filter((o) => o.description?.trim()); assert(i.name?.trim(), "Name the contract."); assert(isDate(i.startDate) && isDate(i.endDate) && i.endDate > i.startDate, "Enter a start date and a later end date."); assert(D(i.price || 0).gt(0), "Enter the contract price."); assert(os.length, "List at least one thing promised to the customer.");
  for (const o of os) { assert(Object.hasOwn(METHODS, o.method), `${o.description}: choose how it is earned.`); assert(D(o.standalonePrice || 0).gt(0), `${o.description}: enter what it would sell for on its own.`); assert(o.method !== "cost" || i.projectId, `${o.description}: choose the project whose costs measure progress.`); assert(!o.startDate || !o.endDate || o.endDate >= o.startDate, `${o.description}: the end date is before the start date.`); }
  return inTx(ctx, async (tx) => {
    assert((await getParty(tx, ctx.companyId, i.customerId)).isCustomer, "Choose a customer."); if (i.projectId) { const [p] = await tx.select().from(projects).where(and(eq(projects.id, i.projectId), eq(projects.companyId, ctx.companyId))); assert(p, "Project not found."); }
    const income = await tx.select({ id: accounts.id }).from(accounts).where(and(eq(accounts.companyId, ctx.companyId), eq(accounts.class, "revenue"))); for (const o of os) assert(income.some((a) => a.id === o.revenueAccountId), `${o.description}: choose a revenue account.`);
    const number = await nextNumber(tx, ctx.companyId, "rev_contract", (await fiscalYearForDate(tx, ctx.companyId, i.startDate)).taxYear), price = round2(i.price), parts = share(price, os.map((o) => o.standalonePrice));
    const [c] = await tx.insert(revContracts).values({ companyId: ctx.companyId, number, name: i.name.trim(), customerId: i.customerId, projectId: i.projectId ?? null, startDate: i.startDate, endDate: i.endDate, price: price.toFixed(2), createdBy: ctx.userId }).returning();
    await tx.insert(revObligations).values(os.map((o, n) => ({ contractId: c.id, description: o.description.trim(), method: o.method, standalonePrice: round2(o.standalonePrice).toFixed(2), allocated: parts[n].toFixed(2), revenueAccountId: o.revenueAccountId, startDate: o.startDate || null, endDate: o.endDate || null }))); await audit(tx, ctx, { entity: "revenue_contract", entityId: c.id, action: "create", newValues: { number, name: c.name, amount: c.price } }); return c.id;
  });
}

/** How much of a promise has been met by a date, from 0 to 1. */
async function progressOf(ctx: Ctx, c: typeof revContracts.$inferSelect, o: Obligation, asOf: string): Promise<Decimal> {
  if (o.method === "time") { const s = o.startDate ?? c.startDate, e = o.endDate ?? c.endDate; return asOf < s ? D(0) : asOf >= e ? D(1) : D(daysBetween(s, asOf) + 1).div(daysBetween(s, e) + 1); }
  if (o.method === "cost") { const r = await projectReport(ctx, c.projectId!, asOf); assert(r.complete != null, "Set the project's expected total cost (or its budget) to measure progress."); return D(r.complete).div(100); }
  return D(o.progress).div(100);
}

export async function setProgress(ctx: Ctx, obligationId: number, progress: string) {
  requirePermission(ctx, "revenue.manage"); const p = D(progress || 0); assert(p.gte(0) && p.lte(100), "Progress is a percentage from 0 to 100.");
  await inTx(ctx, async (tx) => { const [o] = await tx.select().from(revObligations).where(eq(revObligations.id, obligationId)); assert(o, "Promise not found."); const c = await load(tx, ctx, o.contractId); assert(c.status === "active", "This contract has ended."); assert(["milestone", "usage"].includes(o.method), "Progress on this promise is worked out automatically."); await tx.update(revObligations).set({ progress: p.toFixed(4) }).where(eq(revObligations.id, obligationId)); await audit(tx, ctx, { entity: "revenue_contract", entityId: c.id, action: "update", oldValues: { progress: o.progress }, newValues: { number: c.number, progress: p.toFixed(4) } }); });
}

/** Bring recognised revenue up to what has been earned by a date. Corrections to progress or price catch up here. */
export async function recognise(ctx: Ctx, id: number, date: string) {
  requirePermission(ctx, "revenue.manage"); assert(isDate(date), "Enter the date.");
  return inTx(ctx, async (tx) => {
    const c = await load(tx, ctx, id); assert(c.status === "active", "This contract has ended."); const [last] = await tx.select().from(revEntries).where(and(eq(revEntries.contractId, id), eq(revEntries.kind, "recognise"))).orderBy(desc(revEntries.entryDate)).limit(1); assert(!last || date >= last.entryDate, `Revenue was last recognised to ${last?.entryDate}. Choose that date or later.`);
    const os = await promises(tx, id), work = []; for (const o of os) { const target = round2(D(o.allocated).times(await progressOf(within(ctx, tx), c, o, date))); work.push({ o, target, change: target.minus(o.recognised) }); }
    const due = work.filter((w) => !w.change.isZero()), total = sum(due.map((w) => w.change)); assert(due.length, "Nothing more has been earned by this date.");
    const [e] = await tx.insert(revEntries).values({ contractId: id, kind: "recognise", entryDate: date, amount: total.toFixed(2), detail: due.map((w) => ({ obligation: w.o.description, amount: w.change.toFixed(2) })), createdBy: ctx.userId }).returning();
    const seg = { partyId: c.customerId, projectId: c.projectId }, j = await postSystemJournal(tx, ctx, { journalDate: date, source: "revenue", description: `Revenue earned on ${c.number} ${c.name}`, sourceDocType: "rev_contract", sourceDocId: id, sourceDocNo: c.number, lines: due.flatMap((w) => [signed(SYS.ADVANCES_FROM_CUSTOMERS, w.change, { ...seg, description: w.o.description }), signed(w.o.revenueAccountId, w.change.neg(), { ...seg, description: w.o.description })]) });
    await tx.update(revEntries).set({ journalId: j.id }).where(eq(revEntries.id, e.id)); for (const w of due) await tx.update(revObligations).set({ recognised: w.target.toFixed(2) }).where(eq(revObligations.id, w.o.id));
    if (work.every((w) => w.target.eq(w.o.allocated)) && date >= c.endDate) await tx.update(revContracts).set({ status: "completed" }).where(eq(revContracts.id, id));
    await audit(tx, ctx, { entity: "revenue_contract", entityId: id, action: "recognise", newValues: { number: c.number, amount: total.toFixed(2) } }); return j.id;
  });
}

/** A draft invoice on the contract. It credits the contract balance, not revenue. */
export async function billContract(ctx: Ctx, id: number, i: { date: string; amount: string; description?: string }) {
  requirePermission(ctx, "ar.post"); assert(isDate(i.date), "Enter the invoice date."); assert(D(i.amount || 0).gt(0), "Enter the amount to bill.");
  return inTx(ctx, async (tx) => {
    const c = await load(tx, ctx, id); assert(c.status !== "cancelled", "This contract was cancelled."); const left = D(c.price).minus((await billing(tx, ctx, c)).all); assert(D(i.amount).lte(left), `Only Rs ${left.toFixed(2)} of the contract price is still to be billed.`);
    return (await createInvoice(within(ctx, tx), { customerId: c.customerId, invoiceDate: i.date, projectId: c.projectId, reference: c.number, lines: [{ description: i.description?.trim() || c.name, kind: "service", quantity: 1, unitPrice: round2(i.amount).toFixed(2), accountId: (await accountByCode(tx, ctx.companyId, SYS.ADVANCES_FROM_CUSTOMERS)).id }] }))!;
  });
}
async function billing(tx: Tx, ctx: Ctx, c: typeof revContracts.$inferSelect) {
  const rows = await tx.select({ i: arInvoices, amount: arInvoiceLines.amount }).from(arInvoiceLines).innerJoin(arInvoices, eq(arInvoices.id, arInvoiceLines.invoiceId)).innerJoin(accounts, eq(accounts.id, arInvoiceLines.accountId)).where(and(eq(arInvoices.companyId, ctx.companyId), eq(arInvoices.customerId, c.customerId), eq(arInvoices.reference, c.number), eq(accounts.code, SYS.ADVANCES_FROM_CUSTOMERS), sql`${arInvoices.status} <> 'cancelled'`));
  const of = (f: (r: (typeof rows)[number]) => boolean) => sum(rows.filter(f).map((r) => D(r.amount).times(r.i.docType === "credit_note" ? -1 : 1))); return { all: of(() => true), posted: of((r) => r.i.status === "posted"), invoices: [...new Map(rows.map((r) => [r.i.id, r.i])).values()] };
}

/** Change the price or the end date (a renewal), or end the contract early. What is already earned is adjusted at the next recognition. */
export async function modifyContract(ctx: Ctx, id: number, i: { price: string; endDate: string; date: string; reason: string }) {
  requirePermission(ctx, "revenue.manage"); assert(i.reason?.trim(), "Say what changed."); assert(isDate(i.date), "Enter the date of the change."); const price = round2(i.price || 0); assert(price.gt(0), "Enter the new price.");
  await inTx(ctx, async (tx) => {
    const c = await load(tx, ctx, id); assert(c.status !== "cancelled", "This contract was cancelled."); assert(isDate(i.endDate) && i.endDate > c.startDate, "The end date must be after the start date."); assert(price.gte((await billing(tx, ctx, c)).all), "The new price is less than what has already been billed. Issue a credit note first.");
    const os = await promises(tx, id), parts = share(price, os.map((o) => o.standalonePrice)); for (const [n, o] of os.entries()) await tx.update(revObligations).set({ allocated: parts[n].toFixed(2) }).where(eq(revObligations.id, o.id));
    await tx.update(revContracts).set({ price: price.toFixed(2), endDate: i.endDate, status: "active" }).where(eq(revContracts.id, id)); await tx.insert(revEntries).values({ contractId: id, kind: "modify", entryDate: i.date, amount: price.minus(c.price).toFixed(2), detail: { reason: i.reason, from: { price: c.price, endDate: c.endDate }, to: { price: price.toFixed(2), endDate: i.endDate } }, createdBy: ctx.userId });
    await audit(tx, ctx, { entity: "revenue_contract", entityId: id, action: "update", oldValues: { price: c.price, endDate: c.endDate }, newValues: { number: c.number, price: price.toFixed(2), endDate: i.endDate }, reason: i.reason });
  });
}
export async function cancelContract(ctx: Ctx, id: number, date: string, reason: string) {
  requirePermission(ctx, "revenue.manage"); assert(reason?.trim(), "Give a reason."); assert(isDate(date), "Enter the date.");
  await inTx(ctx, async (tx) => { const c = await load(tx, ctx, id); assert(c.status === "active", "This contract has already ended."); const open = (await billing(tx, ctx, c)).posted.minus(sum((await promises(tx, id)).map((o) => o.recognised))); assert(open.isZero(), `Rs ${open.abs().toFixed(2)} is ${open.gt(0) ? "billed but not earned: credit the customer" : "earned but not billed: bill the customer"} before ending the contract.`); await tx.update(revContracts).set({ status: "cancelled" }).where(eq(revContracts.id, id)); await tx.insert(revEntries).values({ contractId: id, kind: "cancel", entryDate: date, amount: "0", detail: { reason }, createdBy: ctx.userId }); await audit(tx, ctx, { entity: "revenue_contract", entityId: id, action: "cancel", newValues: { number: c.number }, reason }); });
}

export async function getContract(ctx: Ctx, id: number, asOf: string) {
  const c = await load(ctx.db, ctx, id), party = await getParty(ctx.db, ctx.companyId, c.customerId), os = await promises(ctx.db, id), bill = await billing(ctx.db, ctx, c), entries = await ctx.db.select().from(revEntries).where(eq(revEntries.contractId, id)).orderBy(asc(revEntries.id));
  const rows = await Promise.all(os.map(async (o) => { let done: Decimal | null = null; try { done = await progressOf(ctx, c, o, asOf); } catch { /* shown as unknown until the project has a cost forecast */ } return { ...o, done: done?.times(100).toFixed(1) ?? null, earned: done ? round2(D(o.allocated).times(done)).toFixed(2) : null, remaining: D(o.allocated).minus(o.recognised).toFixed(2) }; }));
  const recognised = sum(os.map((o) => o.recognised)), balance = bill.posted.minus(recognised);
  return { c, customer: party.legalName, obligations: rows, entries, invoices: bill.invoices, billed: bill.posted.toFixed(2), recognised: recognised.toFixed(2), toBill: D(c.price).minus(bill.all).toFixed(2), remaining: D(c.price).minus(recognised).toFixed(2), liability: balance.gt(0) ? balance.toFixed(2) : "0.00", asset: balance.lt(0) ? balance.abs().toFixed(2) : "0.00", ready: sum(rows.map((r) => D(r.earned ?? r.recognised).minus(r.recognised))).toFixed(2) };
}
export async function listContracts(ctx: Ctx, asOf: string) { const rows = await ctx.db.select({ c: revContracts, customer: parties.legalName }).from(revContracts).innerJoin(parties, eq(parties.id, revContracts.customerId)).where(eq(revContracts.companyId, ctx.companyId)).orderBy(desc(revContracts.id)); return Promise.all(rows.map(async (r) => { const x = await getContract(ctx, r.c.id, asOf); return { ...r, billed: x.billed, recognised: x.recognised, remaining: x.remaining, liability: x.liability, asset: x.asset, ready: x.ready }; })); }
