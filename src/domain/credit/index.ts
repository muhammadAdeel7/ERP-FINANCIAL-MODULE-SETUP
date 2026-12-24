/**
 * Credit control: who owes what, how risky they are, what was said to them, and what it costs.
 * Expected credit losses use the simplified approach of IFRS 9: a loss rate per overdue band.
 */
import { and, asc, desc, eq, gte, lte, sql } from "drizzle-orm";
import { arInvoices, arReceiptAllocations, arReceipts, arWriteOffs, collectionNotes, eclRuns, journals, parties, users } from "@/db/schema";
import type { Ctx } from "../core/context";
import { assert, translateDbError } from "../core/errors";
import { audit } from "../core/audit";
import { requirePermission } from "../core/permissions";
import { daysBetween, isDate } from "../core/dates";
import { D, formatMoney, pct, round2, sum } from "../money";
import { postSystemJournal } from "../gl/journals";
import { aging, trialBalance } from "../reports";

export const BANDS = ["current", "1-30", "31-60", "61-90", "90+"] as const;
export const DEFAULT_RATES: Record<string, string> = { current: "0.5", "1-30": "2", "31-60": "5", "61-90": "15", "90+": "50" };
export const NOTE_KIND = { call: "Phone call", email: "Email", visit: "Visit", promise: "Promise to pay", dispute: "Dispute", letter: "Reminder letter" } as const;
export type NoteKind = keyof typeof NOTE_KIND;

/** Grade A (pays well) to D (high risk), from overdue share, payment habit, broken promises and limit use. */
export function grade(x: { overduePct: number; avgDaysLate: number; broken: number; limitUsePct: number | null; over90: boolean }) {
  let score = 100 - Math.min(x.overduePct * 0.4, 40) - Math.min(Math.max(x.avgDaysLate, 0) * 0.5, 25) - Math.min(x.broken * 10, 20);
  if (x.limitUsePct != null && x.limitUsePct > 90) score -= 10;
  if (x.over90) score -= 15;
  score = Math.max(0, Math.round(score));
  return { score, grade: score >= 80 ? "A" : score >= 60 ? "B" : score >= 40 ? "C" : "D" };
}

/** Promises are kept once receipts since the promise reach the amount; past their date without that, they are broken. */
async function promises(ctx: Ctx, asOf: string) {
  const ps = await ctx.db.select().from(collectionNotes).where(and(eq(collectionNotes.companyId, ctx.companyId), eq(collectionNotes.kind, "promise")));
  const rc = await ctx.db.select({ c: arReceipts.customerId, d: arReceipts.receiptDate, a: arReceipts.amountReceived, w: arReceipts.whtDeducted }).from(arReceipts).where(and(eq(arReceipts.companyId, ctx.companyId), eq(arReceipts.status, "posted")));
  return ps.map((p) => {
    const since = p.createdAt.toISOString().slice(0, 10);
    const got = sum(rc.filter((r) => r.c === p.partyId && r.d >= since && r.d <= p.promiseDate!).map((r) => D(r.a).plus(r.w)));
    return { ...p, state: got.gte(p.amount ?? 0) && got.gt(0) ? "kept" as const : p.promiseDate! < asOf ? "broken" as const : "open" as const };
  });
}

export async function creditOverview(ctx: Ctx, asOf: string) {
  const [ag, cust, proms] = [await aging(ctx, "ar", asOf), await ctx.db.select().from(parties).where(and(eq(parties.companyId, ctx.companyId), eq(parties.isCustomer, true))).orderBy(asc(parties.legalName)), await promises(ctx, asOf)];
  const paid = await ctx.db.select({ c: arReceipts.customerId, d: arReceipts.receiptDate, due: arInvoices.dueDate, amt: arReceiptAllocations.amount }).from(arReceiptAllocations)
    .innerJoin(arReceipts, eq(arReceipts.id, arReceiptAllocations.receiptId)).innerJoin(arInvoices, eq(arInvoices.id, arReceiptAllocations.invoiceId)).where(and(eq(arReceipts.companyId, ctx.companyId), eq(arReceipts.status, "posted"), lte(arReceipts.receiptDate, asOf)));
  const disputes = await ctx.db.select().from(collectionNotes).where(and(eq(collectionNotes.companyId, ctx.companyId), eq(collectionNotes.kind, "dispute"), eq(collectionNotes.status, "open")));
  const last = await ctx.db.select({ p: collectionNotes.partyId, at: sql<string>`max(${collectionNotes.createdAt})::text` }).from(collectionNotes).where(eq(collectionNotes.companyId, ctx.companyId)).groupBy(collectionNotes.partyId);
  const rows = cust.map((p) => {
    const a = ag.parties.find((x) => x.partyId === p.id), total = D(a?.total), overdue = total.minus(a?.buckets.current ?? 0), mine = paid.filter((x) => x.c === p.id), w = sum(mine.map((m) => m.amt));
    const avg = w.isZero() ? 0 : sum(mine.map((m) => D(m.amt).times(daysBetween(m.due, m.d)))).div(w).toNumber();
    const limitUse = p.creditLimit && D(p.creditLimit).gt(0) ? total.div(p.creditLimit).times(100).toNumber() : null, broken = proms.filter((x) => x.partyId === p.id && x.state === "broken").length;
    const g = grade({ overduePct: total.gt(0) ? overdue.div(total).times(100).toNumber() : 0, avgDaysLate: avg, broken, limitUsePct: limitUse, over90: D(a?.buckets["90+"]).gt(0) });
    return { party: p, total: total.toFixed(2), overdue: overdue.toFixed(2), over90: D(a?.buckets["90+"]).toFixed(2), avgDaysLate: Math.round(avg), limitUse, ...g, broken,
      openPromise: proms.filter((x) => x.partyId === p.id && x.state === "open").sort((x, y) => x.promiseDate!.localeCompare(y.promiseDate!))[0] ?? null,
      disputes: disputes.filter((d) => d.partyId === p.id).length, lastContact: last.find((l) => l.p === p.id)?.at?.slice(0, 10) ?? null };
  }).filter((r) => D(r.total).gt(0) || r.party.onHold).sort((x, y) => D(y.overdue).cmp(x.overdue) || D(y.total).cmp(x.total));
  return { rows, aging: ag, overdue: sum(rows.map((r) => r.overdue)).toFixed(2), brokenPromises: proms.filter((p) => p.state === "broken") };
}

export async function customerCredit(ctx: Ctx, partyId: number, asOf: string) {
  const [p] = await ctx.db.select().from(parties).where(and(eq(parties.id, partyId), eq(parties.companyId, ctx.companyId), eq(parties.isCustomer, true)));
  if (!p) return null;
  const all = await creditOverview(ctx, asOf), proms = await promises(ctx, asOf);
  const notes = await ctx.db.select({ n: collectionNotes, by: users.name, invoice: arInvoices.number }).from(collectionNotes).innerJoin(users, eq(users.id, collectionNotes.createdBy)).leftJoin(arInvoices, eq(arInvoices.id, collectionNotes.invoiceId))
    .where(and(eq(collectionNotes.companyId, ctx.companyId), eq(collectionNotes.partyId, partyId))).orderBy(desc(collectionNotes.id));
  return { party: p, row: all.rows.find((r) => r.party.id === partyId) ?? null, items: all.aging.items.filter((i) => i.partyId === partyId).sort((a, b) => a.due.localeCompare(b.due)),
    notes: notes.map((x) => ({ ...x, state: x.n.kind === "promise" ? proms.find((q) => q.id === x.n.id)!.state : x.n.status })) };
}

export async function addNote(ctx: Ctx, i: { partyId: number; invoiceId?: number | null; kind: NoteKind; note: string; promiseDate?: string | null; amount?: string | null }) {
  requirePermission(ctx, "credit.manage");
  assert(i.kind in NOTE_KIND, "Choose what happened."); assert(i.note?.trim(), "Write what was said or agreed.");
  if (i.kind === "promise") { assert(isDate(i.promiseDate), "Enter the date they promised to pay."); assert(D(i.amount || 0).gt(0), "Enter the amount they promised."); }
  return ctx.db.transaction(async (tx) => {
    const [p] = await tx.select().from(parties).where(and(eq(parties.id, i.partyId), eq(parties.companyId, ctx.companyId))); assert(p, "Customer not found.");
    if (i.invoiceId) { const [inv] = await tx.select().from(arInvoices).where(and(eq(arInvoices.id, i.invoiceId), eq(arInvoices.customerId, p.id))); assert(inv, "That invoice is not this customer's."); }
    const [n] = await tx.insert(collectionNotes).values({ companyId: ctx.companyId, partyId: p.id, invoiceId: i.invoiceId ?? null, kind: i.kind, note: i.note.trim(), promiseDate: i.kind === "promise" ? i.promiseDate : null, amount: i.amount ? round2(i.amount).toFixed(2) : null, status: i.kind === "dispute" ? "open" : "done", createdBy: ctx.userId }).returning();
    await audit(tx, ctx, { entity: "collection_note", entityId: n.id, action: "create", newValues: { name: p.legalName, kind: i.kind, note: n.note } });
    return n.id;
  });
}
export async function resolveDispute(ctx: Ctx, id: number, outcome: string) {
  requirePermission(ctx, "credit.manage"); assert(outcome?.trim(), "Say how it was resolved.");
  return ctx.db.transaction(async (tx) => {
    const [n] = await tx.select().from(collectionNotes).where(and(eq(collectionNotes.id, id), eq(collectionNotes.companyId, ctx.companyId))); assert(n?.kind === "dispute" && n.status === "open", "This dispute is already resolved.");
    await tx.update(collectionNotes).set({ status: "resolved", note: `${n.note}\nResolved: ${outcome.trim()}` }).where(eq(collectionNotes.id, id));
    await audit(tx, ctx, { entity: "collection_note", entityId: id, action: "update", oldValues: { status: "open" }, newValues: { status: "resolved" }, reason: outcome });
  });
}
/** Stop (or allow again) new invoices to a customer, or orders and payments to a supplier. */
export async function setHold(ctx: Ctx, partyId: number, hold: boolean, reason?: string) {
  requirePermission(ctx, "credit.manage"); assert(!hold || reason?.trim(), "Give the reason for the hold.");
  return ctx.db.transaction(async (tx) => {
    const [p] = await tx.select().from(parties).where(and(eq(parties.id, partyId), eq(parties.companyId, ctx.companyId))); assert(p, "Not found.");
    await tx.update(parties).set({ onHold: hold, holdReason: hold ? reason!.trim() : null }).where(eq(parties.id, partyId));
    await audit(tx, ctx, { entity: "party", entityId: partyId, action: "update", oldValues: { onHold: p.onHold }, newValues: { name: p.legalName, onHold: hold }, reason });
  });
}

/** Bad debt written off against the allowance (1110). The next expected-loss run tops the allowance up again. */
export async function writeOff(ctx: Ctx, invoiceId: number, i: { date: string; amount: string; reason: string }) {
  requirePermission(ctx, "credit.writeoff"); assert(isDate(i.date), "Enter the date."); assert(i.reason?.trim(), "Give the reason for writing it off.");
  const amt = round2(i.amount || 0); assert(amt.gt(0), "Enter an amount above zero.");
  try {
    return await ctx.db.transaction(async (tx) => {
      const [inv] = await tx.select().from(arInvoices).where(and(eq(arInvoices.id, invoiceId), eq(arInvoices.companyId, ctx.companyId))).for("update");
      assert(inv?.status === "posted" && inv.docType !== "credit_note", "Only a posted invoice can be written off."); assert(i.date >= inv.invoiceDate, "It cannot be written off before it was issued.");
      const open = D(inv.total).minus(inv.amountPaid); assert(amt.lte(open), `Only Rs ${formatMoney(open)} is still owed on ${inv.number}.`);
      const [w] = await tx.insert(arWriteOffs).values({ companyId: ctx.companyId, invoiceId, writeOffDate: i.date, amount: amt.toFixed(2), reason: i.reason.trim(), createdBy: ctx.userId }).returning();
      const j = await postSystemJournal(tx, ctx, { journalDate: i.date, source: "credit", description: `Bad debt written off: ${inv.number}`, sourceDocType: "ar_write_off", sourceDocId: w.id, sourceDocNo: inv.number,
        lines: [{ accountCode: "1110", debit: amt.toFixed(2), partyId: inv.customerId, description: i.reason.trim() }, { accountCode: "1100", credit: amt.toFixed(2), partyId: inv.customerId, description: `${inv.number} written off` }] });
      await tx.update(arWriteOffs).set({ journalId: j.id }).where(eq(arWriteOffs.id, w.id));
      await tx.update(arInvoices).set({ amountPaid: D(inv.amountPaid).plus(amt).toFixed(2) }).where(eq(arInvoices.id, invoiceId));
      await audit(tx, ctx, { entity: "ar_invoice", entityId: invoiceId, action: "write_off", newValues: { number: inv.number, amount: amt.toFixed(2), journal: j.number }, reason: i.reason });
      return { journalId: j.id };
    });
  } catch (e) { translateDbError(e); }
}

export async function eclPreview(ctx: Ctx, asOf: string, rates: Record<string, string>) {
  assert(isDate(asOf), "Enter a date.");
  for (const b of BANDS) assert(/^\d+(\.\d+)?$/.test(rates[b] ?? "") && D(rates[b]).lte(100), `The loss rate for "${b}" must be between 0 and 100%.`);
  const ag = await aging(ctx, "ar", asOf), tb = await trialBalance(ctx, "1900-01-01", asOf);
  const bands = BANDS.map((b) => ({ band: b, exposure: ag.totals[b], rate: rates[b], loss: pct(ag.totals[b], rates[b]).toFixed(2) }));
  const required = sum(bands.map((b) => b.loss)), booked = D(tb.lines.find((l) => l.code === "1110")?.closing).neg();
  return { bands, required: required.toFixed(2), booked: booked.toFixed(2), adjustment: required.minus(booked).toFixed(2) };
}
export async function runEcl(ctx: Ctx, asOf: string, rates: Record<string, string>) {
  requirePermission(ctx, "credit.manage");
  const p = await eclPreview(ctx, asOf, rates), adj = D(p.adjustment);
  assert(!adj.isZero(), "The allowance already equals the expected loss: nothing to post.");
  try {
    return await ctx.db.transaction(async (tx) => {
      const [r] = await tx.insert(eclRuns).values({ companyId: ctx.companyId, asOf, rates: Object.fromEntries(BANDS.map((b) => [b, rates[b]])), exposure: Object.fromEntries(p.bands.map((b) => [b.band, b.exposure])), required: p.required, adjustment: p.adjustment, createdBy: ctx.userId }).returning();
      const a = adj.abs().toFixed(2), up = adj.gt(0);
      const j = await postSystemJournal(tx, ctx, { journalDate: asOf, source: "credit", description: `Expected credit losses at ${asOf}`, sourceDocType: "ecl_run", sourceDocId: r.id,
        lines: [{ accountCode: "6330", ...(up ? { debit: a } : { credit: a }), description: up ? "Increase in allowance" : "Allowance released" }, { accountCode: "1110", ...(up ? { credit: a } : { debit: a }) }] });
      await tx.update(eclRuns).set({ journalId: j.id }).where(eq(eclRuns.id, r.id));
      await audit(tx, ctx, { entity: "ecl_run", entityId: r.id, action: "post", newValues: { number: j.number, amount: p.adjustment, required: p.required } });
      return { journalId: j.id };
    });
  } catch (e) { translateDbError(e); }
}
export const listEclRuns = (ctx: Ctx) => ctx.db.select({ r: eclRuns, journal: journals.number }).from(eclRuns).leftJoin(journals, eq(journals.id, eclRuns.journalId)).where(eq(eclRuns.companyId, ctx.companyId)).orderBy(desc(eclRuns.id));
export const listWriteOffs = (ctx: Ctx, from = "1900-01-01") => ctx.db.select({ w: arWriteOffs, invoice: arInvoices.number, customer: parties.legalName }).from(arWriteOffs).innerJoin(arInvoices, eq(arInvoices.id, arWriteOffs.invoiceId)).innerJoin(parties, eq(parties.id, arInvoices.customerId))
  .where(and(eq(arWriteOffs.companyId, ctx.companyId), gte(arWriteOffs.writeOffDate, from))).orderBy(desc(arWriteOffs.id));
