/**
 * Journal engine (PDF §10.2): balanced entries, maker-checker approval for manual journals,
 * reversing journals, and the rule that posted journals are never edited — only reversed.
 * Database triggers enforce the same rules a second time (drizzle/0001_integrity.sql).
 */
import { and, eq, inArray, isNull, lte } from "drizzle-orm";
import { accounts, journalLines, journals } from "@/db/schema";
import type { Tx } from "@/db/client";
import type { Ctx } from "../core/context";
import { DomainError, assert, translateDbError } from "../core/errors";
import { audit } from "../core/audit";
import { nextNumber } from "../core/sequences";
import { requirePermission } from "../core/permissions";
import { D, round2, sum, toMoney } from "../money";
import { fiscalYearForDate, openPeriodForDate } from "./periods";

type Source = "manual" | "opening" | "ar" | "ap" | "cash" | "tax" | "reversal";
type TaxType = (typeof journalLines.$inferInsert)["taxType"];
type Jurisdiction = (typeof journalLines.$inferInsert)["jurisdiction"];

export interface JournalLineInput {
  accountId?: number;
  accountCode?: string;
  debit?: string | number;
  credit?: string | number;
  description?: string | null;
  locationId?: number | null;
  departmentId?: number | null;
  partyId?: number | null;
  taxType?: TaxType | null;
  jurisdiction?: Jurisdiction | null;
}

export interface JournalInput {
  journalDate: string;
  description: string;
  lines: JournalLineInput[];
  source?: Source;
  autoReverseOn?: string | null;
  sourceDocType?: string | null;
  sourceDocId?: number | null;
  sourceDocNo?: string | null;
}

const SUBLEDGER_SOURCES: Source[] = ["ar", "ap", "cash", "tax", "reversal"];

/** Resolve codes → ids, check every account, and normalise amounts. */
async function prepareLines(tx: Tx, companyId: number, source: Source, lines: JournalLineInput[]) {
  assert(lines.length >= 2, "A journal needs at least two lines.");
  const codes = lines.filter((l) => !l.accountId && l.accountCode).map((l) => l.accountCode!);
  const ids = lines.filter((l) => l.accountId).map((l) => l.accountId!);
  const accs = await tx.select().from(accounts).where(eq(accounts.companyId, companyId));
  const byId = new Map(accs.map((a) => [a.id, a]));
  const byCode = new Map(accs.map((a) => [a.code, a]));
  for (const c of codes) assert(byCode.has(c), `Account ${c} does not exist.`);
  for (const i of ids) assert(byId.has(i), `Account #${i} does not belong to this company.`);

  const out = lines
    .map((l, idx) => {
      const acc = l.accountId ? byId.get(l.accountId)! : byCode.get(l.accountCode!)!;
      const debit = round2(l.debit ?? 0);
      const credit = round2(l.credit ?? 0);
      assert(!debit.isNegative() && !credit.isNegative(), `Line ${idx + 1}: amounts cannot be negative.`);
      assert(!(debit.gt(0) && credit.gt(0)), `Line ${idx + 1}: enter either a debit or a credit, not both.`);
      assert(acc.isActive, `Account ${acc.code} ${acc.name} is inactive.`);
      if (acc.isControl && !SUBLEDGER_SOURCES.includes(source)) {
        throw new DomainError(
          `Account ${acc.code} ${acc.name} is a control account for ${acc.controlModule?.toUpperCase()}. ` +
          `Post through the ${acc.controlModule?.toUpperCase()} module, not a manual journal.`, "control_account");
      }
      return { acc, debit, credit, l };
    })
    .filter((x) => x.debit.gt(0) || x.credit.gt(0));

  const dr = sum(out.map((x) => x.debit));
  const cr = sum(out.map((x) => x.credit));
  assert(out.length >= 2, "A journal needs at least two non-zero lines.");
  assert(dr.eq(cr), `Journal is not balanced: debits ${toMoney(dr)} vs credits ${toMoney(cr)} (difference ${toMoney(dr.minus(cr).abs())}).`);
  return out;
}

async function insertJournal(tx: Tx, ctx: Ctx, input: JournalInput & { reversalOfId?: number }, status: "draft" | "posted") {
  const source = input.source ?? "manual";
  assert(input.description?.trim(), "A journal description is required.");
  const period = await openPeriodForDate(tx, ctx.companyId, input.journalDate);
  const fy = await fiscalYearForDate(tx, ctx.companyId, input.journalDate);
  const prepared = await prepareLines(tx, ctx.companyId, source, input.lines);
  const number = await nextNumber(tx, ctx.companyId, "journal", fy.taxYear);
  const [j] = await tx.insert(journals).values({
    companyId: ctx.companyId, number, journalDate: input.journalDate, periodId: period.id, source,
    sourceDocType: input.sourceDocType ?? null, sourceDocId: input.sourceDocId ?? null, sourceDocNo: input.sourceDocNo ?? null,
    description: input.description.trim(), status: "draft", autoReverseOn: input.autoReverseOn ?? null, reversalOfId: input.reversalOfId ?? null, createdBy: ctx.userId,
  }).returning();
  await tx.insert(journalLines).values(prepared.map((p, i) => ({
    journalId: j.id, lineNo: i + 1, accountId: p.acc.id,
    debit: p.debit.toFixed(2), credit: p.credit.toFixed(2),
    description: p.l.description ?? null, locationId: p.l.locationId ?? null, departmentId: p.l.departmentId ?? null,
    partyId: p.l.partyId ?? null, taxType: p.l.taxType ?? null, jurisdiction: p.l.jurisdiction ?? null,
  })));
  if (status === "posted") {
    await tx.update(journals).set({ status: "posted", postedBy: ctx.userId, postedAt: new Date() }).where(eq(journals.id, j.id));
  }
  return { ...j, status };
}

/** Manual journal → draft. Must be submitted, approved by someone else, then posted. */
export async function createJournal(ctx: Ctx, input: JournalInput) {
  const source = input.source ?? "manual";
  assert(source === "manual" || source === "opening", "Only manual or opening journals can be created directly.");
  requirePermission(ctx, source === "opening" ? "journal.opening" : "journal.create");
  try {
    return await ctx.db.transaction(async (tx) => {
      const j = await insertJournal(tx, ctx, { ...input, source }, "draft");
      await audit(tx, ctx, { entity: "journal", entityId: j.id, action: "create", newValues: { number: j.number, ...input } });
      return j;
    });
  } catch (e) { translateDbError(e); }
}

/** Used by subledgers (AR/AP/cash/tax): create and post in the caller's transaction. */
export async function postSystemJournal(tx: Tx, ctx: Ctx, input: JournalInput & { source: Source }) {
  assert(SUBLEDGER_SOURCES.includes(input.source), "System journals must come from a subledger.");
  const j = await insertJournal(tx, ctx, input, "posted");
  await audit(tx, ctx, { entity: "journal", entityId: j.id, action: "post", newValues: { number: j.number, source: input.source, doc: input.sourceDocNo } });
  return j;
}

async function loadOwn(tx: Tx, ctx: Ctx, id: number) {
  const [j] = await tx.select().from(journals).where(and(eq(journals.id, id), eq(journals.companyId, ctx.companyId)));
  if (!j) throw new DomainError("Journal not found.", "not_found");
  return j;
}

export async function submitJournal(ctx: Ctx, id: number) {
  requirePermission(ctx, "journal.create");
  return ctx.db.transaction(async (tx) => {
    const j = await loadOwn(tx, ctx, id);
    assert(j.status === "draft", `Only draft journals can be submitted (this one is ${j.status}).`);
    await tx.update(journals).set({ status: "pending_approval" }).where(eq(journals.id, id));
    await audit(tx, ctx, { entity: "journal", entityId: id, action: "submit", oldValues: { status: j.status }, newValues: { status: "pending_approval" } });
  });
}

/** Maker-checker: the approver must be a different person from the preparer. */
export async function approveJournal(ctx: Ctx, id: number) {
  requirePermission(ctx, "journal.approve");
  return ctx.db.transaction(async (tx) => {
    const j = await loadOwn(tx, ctx, id);
    assert(j.status === "pending_approval", `Only journals pending approval can be approved (this one is ${j.status}).`);
    assert(j.createdBy !== ctx.userId, "You prepared this journal, so someone else must approve it (maker-checker).");
    await tx.update(journals).set({ status: "approved", approvedBy: ctx.userId, approvedAt: new Date() }).where(eq(journals.id, id));
    await audit(tx, ctx, { entity: "journal", entityId: id, action: "approve", oldValues: { status: j.status }, newValues: { status: "approved" } });
  });
}

export async function rejectJournal(ctx: Ctx, id: number, reason: string) {
  requirePermission(ctx, "journal.approve");
  return ctx.db.transaction(async (tx) => {
    const j = await loadOwn(tx, ctx, id);
    assert(j.status === "pending_approval", "Only journals pending approval can be sent back.");
    await tx.update(journals).set({ status: "draft" }).where(eq(journals.id, id));
    await audit(tx, ctx, { entity: "journal", entityId: id, action: "reject", oldValues: { status: j.status }, newValues: { status: "draft" }, reason });
  });
}

export async function postJournal(ctx: Ctx, id: number) {
  requirePermission(ctx, "journal.post");
  try {
    return await ctx.db.transaction(async (tx) => {
      const j = await loadOwn(tx, ctx, id);
      assert(j.status === "approved", `Only approved journals can be posted (this one is ${j.status}).`);
      await openPeriodForDate(tx, ctx.companyId, j.journalDate);
      await tx.update(journals).set({ status: "posted", postedBy: ctx.userId, postedAt: new Date() }).where(eq(journals.id, id));
      await audit(tx, ctx, { entity: "journal", entityId: id, action: "post", oldValues: { status: j.status }, newValues: { status: "posted" } });
    });
  } catch (e) { translateDbError(e); }
}

/** Delete a draft that was never posted. */
export async function discardJournal(ctx: Ctx, id: number) {
  requirePermission(ctx, "journal.create");
  return ctx.db.transaction(async (tx) => {
    const j = await loadOwn(tx, ctx, id);
    assert(j.status === "draft", "Only draft journals can be discarded.");
    assert(j.source === "manual" || j.source === "opening", "System journals cannot be discarded.");
    await tx.delete(journalLines).where(eq(journalLines.journalId, id));
    await tx.delete(journals).where(eq(journals.id, id));
    await audit(tx, ctx, { entity: "journal", entityId: id, action: "discard", oldValues: { number: j.number } });
  });
}

/** Internal: reverse inside an existing transaction. */
export async function reverseJournalTx(tx: Tx, ctx: Ctx, id: number, reversalDate: string, reason: string) {
  const j = await loadOwn(tx, ctx, id);
  assert(j.status === "posted", `Only posted journals can be reversed (this one is ${j.status}).`);
  assert(reversalDate >= j.journalDate, "The reversal date cannot be before the original journal date.");
  const lines = await tx.select().from(journalLines).where(eq(journalLines.journalId, id)).orderBy(journalLines.lineNo);
  const rev = await insertJournal(tx, ctx, {
    journalDate: reversalDate, source: "reversal", description: `Reversal of ${j.number}: ${reason}`,
    sourceDocType: j.sourceDocType, sourceDocId: j.sourceDocId, sourceDocNo: j.sourceDocNo, reversalOfId: j.id,
    lines: lines.map((l) => ({
      accountId: l.accountId, debit: l.credit, credit: l.debit, description: l.description,
      locationId: l.locationId, departmentId: l.departmentId, partyId: l.partyId, taxType: l.taxType, jurisdiction: l.jurisdiction,
    })),
  }, "posted");
  await tx.update(journals).set({ status: "reversed", reversedById: rev.id }).where(eq(journals.id, j.id));
  await audit(tx, ctx, { entity: "journal", entityId: id, action: "reverse", oldValues: { status: "posted" }, newValues: { status: "reversed", reversal: rev.number }, reason });
  return rev;
}

export async function reverseJournal(ctx: Ctx, id: number, reversalDate: string, reason: string) {
  requirePermission(ctx, "journal.reverse");
  assert(reason?.trim(), "A reason is required to reverse a journal.");
  try {
    return await ctx.db.transaction(async (tx) => {
      const j = await loadOwn(tx, ctx, id);
      assert(j.source === "manual" || j.source === "opening",
        "This journal was created by a subledger document. Reverse it by cancelling or crediting that document.");
      return reverseJournalTx(tx, ctx, id, reversalDate, reason);
    });
  } catch (e) { translateDbError(e); }
}

/** Reverse accrual journals whose auto-reverse date has arrived. Returns the reversal numbers. */
export async function processAutoReversals(ctx: Ctx, asOf: string) {
  requirePermission(ctx, "journal.reverse");
  return ctx.db.transaction(async (tx) => {
    const due = await tx.select().from(journals).where(and(
      eq(journals.companyId, ctx.companyId), eq(journals.status, "posted"),
      lte(journals.autoReverseOn, asOf), isNull(journals.reversedById),
    ));
    const out: string[] = [];
    for (const j of due) out.push((await reverseJournalTx(tx, ctx, j.id, j.autoReverseOn!, "Automatic reversal")).number);
    return out;
  });
}

export async function getJournal(ctx: Ctx, id: number) {
  const j = await loadOwn(ctx.db, ctx, id);
  const lines = await ctx.db.select({ line: journalLines, account: accounts })
    .from(journalLines).innerJoin(accounts, eq(accounts.id, journalLines.accountId))
    .where(eq(journalLines.journalId, id)).orderBy(journalLines.lineNo);
  const totals = { debit: toMoney(sum(lines.map((l) => l.line.debit))), credit: toMoney(sum(lines.map((l) => l.line.credit))) };
  return { journal: j, lines, totals };
}

export const POSTED_STATUSES = ["posted", "reversed"] as const;
export const postedFilter = () => inArray(journals.status, [...POSTED_STATUSES]);
export { D };
