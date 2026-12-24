/**
 * Journal engine (PDF §10.2): balanced entries, maker-checker approval for manual journals,
 * reversing journals, and the rule that posted journals are never edited — only reversed.
 * Database triggers enforce the same rules a second time (drizzle/0001_integrity.sql).
 */
import { and, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import { accounts, items, journalLines, journals, projects } from "@/db/schema";
import type { Tx } from "@/db/client";
import type { Ctx } from "../core/context";
import { DomainError, assert, translateDbError } from "../core/errors";
import { audit } from "../core/audit";
import { notifyDeclined } from "../notifications";
import { nextNumber } from "../core/sequences";
import { requirePermission } from "../core/permissions";
import { D, round2, sum, toMoney } from "../money";
import { fiscalYearForDate, openPeriodForDate } from "./periods";
import { assertWithinBudget } from "./funds";
import { clearSignOffs, signOff } from "../workflow";

type Source = "manual" | "opening" | "ar" | "ap" | "cash" | "tax" | "reversal" | "fa" | "schedule" | "expense" | "credit" | "close" | "fx" | "po" | "stock" | "payroll" | "alloc" | "jv" | "hub" | "revenue";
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
  projectId?: number | null;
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
  /** Tags every line that has no project of its own. */
  projectId?: number | null;
}

const SUBLEDGER_SOURCES: Source[] = ["ar", "ap", "cash", "tax", "reversal", "fa", "schedule", "expense", "credit", "close", "fx", "po", "stock", "payroll", "alloc", "jv", "hub", "revenue"];

/** Accounts kept by the stock records: only stock postings may touch them, or the two would stop agreeing. */
const STOCK_SOURCES: Source[] = ["ar", "ap", "po", "stock", "reversal", "opening", "close"];
export async function stockAccountIds(tx: Tx, companyId: number) {
  return new Set((await tx.selectDistinct({ id: items.inventoryAccountId }).from(items).where(and(eq(items.companyId, companyId), eq(items.stocked, true)))).map((r) => r.id));
}
async function assertNotStock(tx: Tx, companyId: number, source: Source, accs: { id: number; code: string; name: string }[]) {
  if (STOCK_SOURCES.includes(source)) return;
  const kept = await stockAccountIds(tx, companyId), hit = accs.find((a) => kept.has(a.id));
  if (hit) throw new DomainError(`Account ${hit.code} ${hit.name} is kept by the stock records. Use a stock entry (Inventory, Stock entries) instead.`, "control_account");
}

/** Resolve codes → ids, check every account, and normalise amounts. */
export async function prepareLines(tx: Tx, companyId: number, source: Source, lines: JournalLineInput[]) {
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

  await assertNotStock(tx, companyId, source, out.map((x) => x.acc));
  const dr = sum(out.map((x) => x.debit));
  const cr = sum(out.map((x) => x.credit));
  assert(out.length >= 2, "A journal needs at least two non-zero lines.");
  assert(dr.eq(cr), `Journal is not balanced: debits ${toMoney(dr)} vs credits ${toMoney(cr)} (difference ${toMoney(dr.minus(cr).abs())}).`);
  return out;
}

/** Nothing new may be charged to a closed project; corrections of what is already there may. */
async function assertProjectsOpen(tx: Tx, companyId: number, ids: (number | null | undefined)[], source: Source) {
  const want = [...new Set(ids.filter((x): x is number => !!x))]; if (!want.length) return;
  const found = await tx.select().from(projects).where(and(eq(projects.companyId, companyId), inArray(projects.id, want)));
  assert(found.length === want.length, "Project not found.");
  const shut = found.find((p) => p.status === "closed"); assert(!shut || source === "reversal", `Project ${shut?.code} is closed. Reopen it first.`);
}

async function insertJournal(tx: Tx, ctx: Ctx, input: JournalInput & { reversalOfId?: number }, status: "draft" | "posted") {
  const source = input.source ?? "manual";
  assert(input.description?.trim(), "A journal description is required.");
  const period = await openPeriodForDate(tx, ctx.companyId, input.journalDate);
  const fy = await fiscalYearForDate(tx, ctx.companyId, input.journalDate);
  const prepared = await prepareLines(tx, ctx.companyId, source, input.lines);
  await assertProjectsOpen(tx, ctx.companyId, [...prepared.map((p) => p.l.projectId), input.projectId], source);
  const number = await nextNumber(tx, ctx.companyId, "journal", fy.taxYear);
  const [j] = await tx.insert(journals).values({
    companyId: ctx.companyId, number, journalDate: input.journalDate, periodId: period.id, source,
    sourceDocType: input.sourceDocType ?? null, sourceDocId: input.sourceDocId ?? null, sourceDocNo: input.sourceDocNo ?? null,
    description: input.description.trim(), status: "draft", autoReverseOn: input.autoReverseOn ?? null, reversalOfId: input.reversalOfId ?? null, createdBy: ctx.userId,
  }).returning();
  await tx.insert(journalLines).values(prepared.map((p, i) => ({
    journalId: j.id, lineNo: i + 1, accountId: p.acc.id,
    debit: p.debit.toFixed(2), credit: p.credit.toFixed(2),
    description: p.l.description ?? null, locationId: p.l.locationId ?? null, departmentId: p.l.departmentId ?? null, projectId: p.l.projectId ?? input.projectId ?? null,
    partyId: p.l.partyId ?? null, taxType: p.l.taxType ?? null, jurisdiction: p.l.jurisdiction ?? null,
  })));
  if (status === "posted") {
    if (source !== "close" && source !== "reversal" && source !== "ar") { // the cost of a sale is not a spending decision
      await assertWithinBudget(tx, ctx.companyId, input.journalDate, prepared.map((p) => ({ acc: p.acc, departmentId: p.l.departmentId ?? null, net: p.debit.minus(p.credit) })));
    }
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
    const [size] = await tx.select({ v: sql<string>`coalesce(sum(${journalLines.debit}), 0)` }).from(journalLines).where(eq(journalLines.journalId, id));
    if (!(await signOff(tx, ctx, { document: "journal", id, entity: "journal", amount: size.v }))) return;
    await tx.update(journals).set({ status: "approved", approvedBy: ctx.userId, approvedAt: new Date() }).where(eq(journals.id, id));
    await audit(tx, ctx, { entity: "journal", entityId: id, action: "approve", oldValues: { status: j.status }, newValues: { status: "approved" } });
  });
}

export async function rejectJournal(ctx: Ctx, id: number, reason: string) {
  requirePermission(ctx, "journal.approve");
  return ctx.db.transaction(async (tx) => {
    const j = await loadOwn(tx, ctx, id);
    assert(j.status === "pending_approval", "Only journals pending approval can be sent back.");
    await tx.update(journals).set({ status: "draft" }).where(eq(journals.id, id)); await clearSignOffs(tx, ctx, "journal", id);
    await audit(tx, ctx, { entity: "journal", entityId: id, action: "reject", oldValues: { status: j.status }, newValues: { status: "draft" }, reason });
    await notifyDeclined(tx, ctx, { to: j.createdBy, what: `Journal ${j.number}`, reason, href: `/gl/journals/${id}` });
  });
}

/** The last checks before the ledger: an open month, stock accounts left alone, and the budget. */
async function checkAndPost(tx: Tx, ctx: Ctx, j: typeof journals.$inferSelect) {
  await openPeriodForDate(tx, ctx.companyId, j.journalDate);
  const own = await tx.select({ line: journalLines, acc: accounts }).from(journalLines).innerJoin(accounts, eq(accounts.id, journalLines.accountId)).where(eq(journalLines.journalId, j.id));
  await assertNotStock(tx, ctx.companyId, j.source, own.map((o) => o.acc));
  await assertWithinBudget(tx, ctx.companyId, j.journalDate, own.map(({ line, acc }) => ({ acc, departmentId: line.departmentId, net: D(line.debit).minus(line.credit) })));
  await tx.update(journals).set({ status: "posted", postedBy: ctx.userId, postedAt: new Date() }).where(eq(journals.id, j.id));
}

export async function postJournal(ctx: Ctx, id: number) {
  requirePermission(ctx, "journal.post");
  try {
    return await ctx.db.transaction(async (tx) => {
      const j = await loadOwn(tx, ctx, id);
      assert(j.status === "approved", `Only approved journals can be posted (this one is ${j.status}).`);
      await checkAndPost(tx, ctx, j);
      await audit(tx, ctx, { entity: "journal", entityId: id, action: "post", oldValues: { status: j.status }, newValues: { status: "posted" } });
    });
  } catch (e) { translateDbError(e); }
}

/** A journal from a bulk upload: created and posted in one step, without approval. */
export async function createUploadedJournal(ctx: Ctx, input: JournalInput) {
  requirePermission(ctx, "journal.create"); requirePermission(ctx, "journal.post");
  try {
    return await ctx.db.transaction(async (tx) => {
      const j = await insertJournal(tx, ctx, { ...input, source: "manual" }, "posted");
      await audit(tx, ctx, { entity: "journal", entityId: j.id, action: "post", newValues: { number: j.number, ...input }, reason: "Bulk upload. Bulk uploads need no approval" }); return j;
    });
  } catch (e) { translateDbError(e); }
}
/** The same for journals uploaded earlier that still wait. Bulk uploads skip approval: whoever uploads the file posts it. Every other rule of posting still applies, and the history says why nobody approved. */
export async function postUploadedJournal(ctx: Ctx, id: number, why: string) {
  requirePermission(ctx, "journal.create"); requirePermission(ctx, "journal.post");
  try {
    return await ctx.db.transaction(async (tx) => {
      const j = await loadOwn(tx, ctx, id); assert(j.source === "manual" && ["draft", "pending_approval", "approved"].includes(j.status), `Journal ${j.number} is already ${j.status}.`);
      await checkAndPost(tx, ctx, j); await clearSignOffs(tx, ctx, "journal", id);
      await audit(tx, ctx, { entity: "journal", entityId: id, action: "post", oldValues: { status: j.status }, newValues: { status: "posted" }, reason: j.status === "approved" ? why : `${why}. Bulk uploads need no approval` });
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
      locationId: l.locationId, departmentId: l.departmentId, projectId: l.projectId, partyId: l.partyId, taxType: l.taxType, jurisdiction: l.jurisdiction,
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
