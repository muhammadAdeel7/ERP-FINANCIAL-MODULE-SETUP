/**
 * Cash Management (roadmap phase 4): bank accounts, bank statements (entered or imported),
 * reconciliation of statement lines to ledger lines on the bank's GL account, journals for items
 * that appear only on the statement (bank charges, profit on deposits), bank transfers, cash
 * position and the bank reconciliation statement. Month-end checklist item 4 reads from here.
 */
import { and, asc, desc, eq, isNull, lte, or, sql } from "drizzle-orm";
import { accounts, bankAccounts, bankStatementLines, bankStatements, bankTransfers, journalLines, journals, parties } from "@/db/schema";
import type { Tx } from "@/db/client";
import type { Ctx } from "../core/context";
import { DomainError, assert, translateDbError } from "../core/errors";
import { audit } from "../core/audit";
import { nextNumber } from "../core/sequences";
import { requirePermission } from "../core/permissions";
import { D, round2, sum } from "../money";
import { postSystemJournal, postedFilter } from "../gl/journals";
import { fiscalYearForDate } from "../gl/periods";

const MATCH_WINDOW_DAYS = 10;
const dayDiff = (a: string, b: string) => Math.abs((Date.parse(a) - Date.parse(b)) / 86_400_000);

// ───────────────────────────── Bank accounts (setup) ─────────────────────────────
export async function listBanks(ctx: Ctx) {
  return ctx.db.select({ b: bankAccounts, glCode: accounts.code, glName: accounts.name }).from(bankAccounts)
    .innerJoin(accounts, eq(accounts.id, bankAccounts.glAccountId))
    .where(eq(bankAccounts.companyId, ctx.companyId)).orderBy(asc(bankAccounts.id));
}

/** ISO 13616: move the first four characters to the end, turn letters into numbers, and the remainder by 97 must be 1. */
export const ibanValid = (iban: string) => [...(iban.slice(4) + iban.slice(0, 4))].map((c) => parseInt(c, 36).toString()).join("").split("").reduce((r, d) => (r * 10 + Number(d)) % 97, 0) === 1;

export async function saveBank(ctx: Ctx, input: { id?: number; name: string; bankName?: string | null; iban?: string | null; glAccountId: number; currency?: string | null; isActive?: boolean }) {
  requirePermission(ctx, "setup.manage");
  assert(input.name?.trim(), "Enter a name.");
  if (input.iban) assert(/^PK\d{2}[A-Z]{4}\d{16}$/.test(input.iban.replace(/\s/g, "")), "A Pakistani IBAN looks like PK36MEZN0001234567890123 (24 characters).");
  if (input.iban) {
    // Check digits catch a mistyped number. Accounts saved before this check keep their number until it is changed.
    const iban = input.iban.replace(/\s/g, ""), [old] = input.id ? await ctx.db.select({ iban: bankAccounts.iban }).from(bankAccounts).where(and(eq(bankAccounts.id, input.id), eq(bankAccounts.companyId, ctx.companyId))) : [];
    assert(old?.iban === iban || ibanValid(iban), "That IBAN's check digits are wrong. Check it against the cheque book.");
  }
  assert(!input.currency || /^[A-Z]{3}$/.test(input.currency), "Choose the currency of the account.");
  try {
    return await ctx.db.transaction(async (tx) => {
      const [gl] = await tx.select().from(accounts).where(and(eq(accounts.id, input.glAccountId), eq(accounts.companyId, ctx.companyId)));
      assert(gl && gl.class === "asset", "The GL account must be an asset (cash or bank) account.");
      const values = { companyId: ctx.companyId, name: input.name.trim(), bankName: input.bankName || null, iban: input.iban?.replace(/\s/g, "") || null, glAccountId: input.glAccountId, isActive: input.isActive ?? true, ...(input.currency ? { currency: input.currency } : {}) };
      if (input.id) {
        await tx.update(bankAccounts).set(values).where(and(eq(bankAccounts.id, input.id), eq(bankAccounts.companyId, ctx.companyId)));
        await audit(tx, ctx, { entity: "bank_account", entityId: input.id, action: "update", newValues: values });
        return input.id;
      }
      const [b] = await tx.insert(bankAccounts).values(values).returning();
      await audit(tx, ctx, { entity: "bank_account", entityId: b.id, action: "create", newValues: values });
      return b.id;
    });
  } catch (e) { translateDbError(e); }
}

async function loadBank(tx: Tx, ctx: Ctx, id: number) {
  const [b] = await tx.select().from(bankAccounts).where(and(eq(bankAccounts.id, id), eq(bankAccounts.companyId, ctx.companyId)));
  if (!b) throw new DomainError("Bank account not found.", "not_found");
  return b;
}

// ───────────────────────────── Statements ─────────────────────────────
import type { StatementLineInput } from "./csv";
export type { StatementLineInput } from "./csv";
export { parseStatementCsv } from "./csv";
export interface StatementInput { bankAccountId: number; statementNo: string; statementDate: string; openingBalance: string; closingBalance: string; lines: StatementLineInput[] }

export async function createStatement(ctx: Ctx, input: StatementInput) {
  requirePermission(ctx, "cm.manage");
  assert(input.statementNo?.trim(), "Enter the statement number.");
  assert(input.lines.length > 0, "A statement needs at least one line.");
  const open = round2(input.openingBalance), close = round2(input.closingBalance);
  const movement = sum(input.lines.map((l) => round2(l.amount)));
  assert(open.plus(movement).eq(close),
    `Opening ${open.toFixed(2)} plus lines ${movement.toFixed(2)} is ${open.plus(movement).toFixed(2)}, not the closing balance ${close.toFixed(2)}.`);
  for (const [i, l] of input.lines.entries()) {
    assert(l.txnDate <= input.statementDate, `Line ${i + 1} is dated after the statement date.`);
    assert(!round2(l.amount).isZero(), `Line ${i + 1} has a zero amount.`);
  }
  try {
    return await ctx.db.transaction(async (tx) => {
      await loadBank(tx, ctx, input.bankAccountId);
      const [prev] = await tx.select().from(bankStatements).where(eq(bankStatements.bankAccountId, input.bankAccountId))
        .orderBy(desc(bankStatements.statementDate), desc(bankStatements.id)).limit(1);
      if (prev) {
        assert(input.statementDate > prev.statementDate, `The last statement for this account is dated ${prev.statementDate}; a new one must be later.`);
        assert(D(prev.closingBalance).eq(open), `Opening balance must equal the previous statement's closing balance (${prev.closingBalance}).`);
      }
      const [st] = await tx.insert(bankStatements).values({
        companyId: ctx.companyId, bankAccountId: input.bankAccountId, statementNo: input.statementNo.trim(), statementDate: input.statementDate,
        openingBalance: open.toFixed(2), closingBalance: close.toFixed(2), createdBy: ctx.userId,
      }).returning();
      await tx.insert(bankStatementLines).values(input.lines.map((l, i) => ({
        statementId: st.id, lineNo: i + 1, txnDate: l.txnDate, description: l.description.trim(), reference: l.reference || null, amount: round2(l.amount).toFixed(2),
      })));
      await audit(tx, ctx, { entity: "bank_statement", entityId: st.id, action: "create", newValues: { ...input, lines: input.lines.length } });
      return st.id;
    });
  } catch (e) { translateDbError(e); }
}

export async function listStatements(ctx: Ctx) {
  return ctx.db.select({
    s: bankStatements, bank: bankAccounts.name,
    lines: sql<number>`(select count(*) from ${bankStatementLines} where ${bankStatementLines.statementId} = ${bankStatements.id})::int`,
    open: sql<number>`(select count(*) from ${bankStatementLines} where ${bankStatementLines.statementId} = ${bankStatements.id} and ${bankStatementLines.status} = 'unreconciled')::int`,
  }).from(bankStatements).innerJoin(bankAccounts, eq(bankAccounts.id, bankStatements.bankAccountId))
    .where(eq(bankStatements.companyId, ctx.companyId)).orderBy(desc(bankStatements.statementDate), desc(bankStatements.id));
}

/** Posted ledger lines on a GL account that no statement line has claimed. Signed: + = money in. */
async function unclearedBookLines(tx: Tx, ctx: Ctx, glAccountId: number, upTo?: string) {
  const rows = await tx.select({
    id: journalLines.id, journalId: journals.id, number: journals.number, date: journals.journalDate, description: journals.description,
    lineDescription: journalLines.description, docNo: journals.sourceDocNo, party: parties.legalName,
    amount: sql<string>`${journalLines.debit} - ${journalLines.credit}`,
  }).from(journalLines).innerJoin(journals, eq(journals.id, journalLines.journalId)).leftJoin(parties, eq(parties.id, journalLines.partyId))
    .leftJoin(bankStatementLines, eq(bankStatementLines.journalLineId, journalLines.id))
    .where(and(eq(journals.companyId, ctx.companyId), postedFilter(), eq(journalLines.accountId, glAccountId), isNull(bankStatementLines.id),
      upTo ? lte(journals.journalDate, upTo) : undefined))
    .orderBy(asc(journals.journalDate), asc(journalLines.id));
  return rows.map((r) => ({ ...r, amount: D(r.amount).toFixed(2) }));
}

export async function getStatement(ctx: Ctx, id: number) {
  const [row] = await ctx.db.select({ s: bankStatements, bank: bankAccounts }).from(bankStatements)
    .innerJoin(bankAccounts, eq(bankAccounts.id, bankStatements.bankAccountId))
    .where(and(eq(bankStatements.id, id), eq(bankStatements.companyId, ctx.companyId)));
  if (!row) return null;
  const lines = await ctx.db.select({ l: bankStatementLines, jNumber: journals.number, jId: journals.id }).from(bankStatementLines)
    .leftJoin(journalLines, eq(journalLines.id, bankStatementLines.journalLineId)).leftJoin(journals, eq(journals.id, journalLines.journalId))
    .where(eq(bankStatementLines.statementId, id)).orderBy(asc(bankStatementLines.lineNo));
  const book = await unclearedBookLines(ctx.db as unknown as Tx, ctx, row.bank.glAccountId);
  const suggestions = Object.fromEntries(lines.filter((x) => x.l.status === "unreconciled").map((x) => [x.l.id,
    book.filter((b) => D(b.amount).eq(x.l.amount) && dayDiff(b.date, x.l.txnDate) <= MATCH_WINDOW_DAYS).map((b) => b.id)]));
  return { ...row, lines, book, suggestions };
}

async function loadStmtLine(tx: Tx, ctx: Ctx, lineId: number) {
  const [row] = await tx.select({ l: bankStatementLines, s: bankStatements, bank: bankAccounts }).from(bankStatementLines)
    .innerJoin(bankStatements, eq(bankStatements.id, bankStatementLines.statementId)).innerJoin(bankAccounts, eq(bankAccounts.id, bankStatements.bankAccountId))
    .where(and(eq(bankStatementLines.id, lineId), eq(bankStatements.companyId, ctx.companyId)));
  if (!row) throw new DomainError("Statement line not found.", "not_found");
  return row;
}

async function matchTx(tx: Tx, ctx: Ctx, lineId: number, journalLineId: number) {
  const { l, bank } = await loadStmtLine(tx, ctx, lineId);
  assert(l.status === "unreconciled", `Statement line ${l.lineNo} is already reconciled.`);
  const [jl] = await tx.select({ jl: journalLines, j: journals }).from(journalLines).innerJoin(journals, eq(journals.id, journalLines.journalId))
    .where(and(eq(journalLines.id, journalLineId), eq(journals.companyId, ctx.companyId)));
  assert(jl, "Ledger line not found.");
  assert(["posted", "reversed"].includes(jl.j.status), "Only posted ledger lines can be reconciled.");
  assert(jl.jl.accountId === bank.glAccountId, "That ledger line is not on this bank's GL account.");
  assert(D(jl.jl.debit).minus(jl.jl.credit).eq(l.amount), "Amounts differ: the ledger line must equal the statement line.");
  const [taken] = await tx.select({ id: bankStatementLines.id }).from(bankStatementLines).where(eq(bankStatementLines.journalLineId, journalLineId));
  assert(!taken, "That ledger line is already matched to another statement line.");
  await tx.update(bankStatementLines).set({ status: "reconciled", journalLineId, reconciledBy: ctx.userId, reconciledAt: new Date() }).where(eq(bankStatementLines.id, lineId));
  await audit(tx, ctx, { entity: "bank_statement_line", entityId: lineId, action: "reconcile", newValues: { journalLineId, journal: jl.j.number } });
}

export async function matchLine(ctx: Ctx, lineId: number, journalLineId: number) {
  requirePermission(ctx, "cm.manage");
  try { return await ctx.db.transaction((tx) => matchTx(tx, ctx, lineId, journalLineId)); } catch (e) { translateDbError(e); }
}

/** Text used to compare a statement line with a ledger line: letters and digits only, lower case. */
const norm = (v: string | null | undefined) => (v ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

/** Bank-only items recognised by their wording, and the kind of account they post to. */
const RULES: { test: RegExp; sign: 1 | -1; account: RegExp; label: string }[] = [
  { test: /charge|fee|commission|excise|\bfed\b|sms alert|cheque book|ledger fee/i, sign: -1, account: /bank charge|bank fee|finance cost/i, label: "Bank charges" },
  { test: /profit|interest|return on deposit|markup received/i, sign: 1, account: /profit on (bank|deposit)|interest income|return on deposit|other income/i, label: "Profit on deposit" },
];

/**
 * Automatic reconciliation of a statement.
 * 1. Matches each line to a ledger line with the same amount within the date window. Where several qualify,
 *    the one whose document or journal number appears in the line's reference or description wins, then
 *    the one on the same date. Lines that stay ambiguous are left for a person.
 * 2. Lines that are bank-only items (charges, profit on deposit) are posted to the matching expense or
 *    income account and reconciled, when the chart has such an account.
 */
export async function autoReconcile(ctx: Ctx, statementId: number) {
  requirePermission(ctx, "cm.manage");
  const st = await getStatement(ctx, statementId);
  assert(st, "Statement not found.");
  const book = new Map(st.book.map((b) => [b.id, b]));
  const scored: { line: number; cand: number; score: number }[] = [];
  for (const { l } of st.lines) {
    if (l.status !== "unreconciled") continue;
    const ids = st.suggestions[l.id] ?? [];
    const text = norm(`${l.reference ?? ""} ${l.description}`);
    const rows = ids.map((id) => {
      const b = book.get(id)!;
      const ref = [b.docNo, b.number].some((n) => norm(n).length >= 4 && text.includes(norm(n)));
      const party = b.party && norm(b.party).length >= 4 && text.includes(norm(b.party).slice(0, 8));
      return { line: l.id, cand: id, score: (ref ? 100 : 0) + (party ? 20 : 0) + (b.date === l.txnDate ? 10 : 0) - dayDiff(b.date, l.txnDate) };
    }).sort((x, y) => y.score - x.score);
    // Accept a single candidate, or a clear winner (beats the runner-up by a reference, party or same-day match).
    if (rows.length === 1 || (rows.length > 1 && rows[0].score - rows[1].score >= 10)) scored.push(rows[0]);
  }
  scored.sort((x, y) => y.score - x.score);
  const usedLines = new Set<number>(), usedBook = new Set<number>(), pairs: [number, number][] = [];
  for (const p of scored) {
    if (usedLines.has(p.line) || usedBook.has(p.cand)) continue;
    usedLines.add(p.line); usedBook.add(p.cand); pairs.push([p.line, p.cand]);
  }
  try {
    await ctx.db.transaction(async (tx) => { for (const [l, j] of pairs) await matchTx(tx, ctx, l, j); });
  } catch (e) { translateDbError(e); }

  // Bank-only items by rule.
  const accs = await ctx.db.select({ id: accounts.id, name: accounts.name, isControl: accounts.isControl, isActive: accounts.isActive }).from(accounts)
    .where(eq(accounts.companyId, ctx.companyId));
  let entries = 0;
  const skipped: string[] = [];
  for (const { l } of st.lines) {
    if (l.status !== "unreconciled" || usedLines.has(l.id) || (st.suggestions[l.id] ?? []).length > 0) continue;
    const rule = RULES.find((r) => r.test.test(l.description) && Math.sign(Number(l.amount)) === r.sign);
    if (!rule) continue;
    const acc = accs.find((a) => a.isActive && !a.isControl && rule.account.test(a.name));
    if (!acc) { skipped.push(`${rule.label}: no matching account in the chart`); continue; }
    try { await createEntryFromLine(ctx, l.id, { accountId: acc.id, description: `${rule.label}: ${l.description}` }); entries++; }
    catch (e) { skipped.push(`Line ${l.lineNo}: ${(e as Error).message}`); }
  }
  await audit(ctx.db, ctx, { entity: "bank_statement", entityId: statementId, action: "auto_match", newValues: { matched: pairs.length, entries } });
  return { matched: pairs.length, entries, skipped };
}

/** Auto-reconcile every statement that still has open lines. */
export async function autoReconcileAll(ctx: Ctx) {
  requirePermission(ctx, "cm.manage");
  const open = (await listStatements(ctx)).filter((s) => s.open > 0);
  let matched = 0, entries = 0;
  for (const s of open) { const r = await autoReconcile(ctx, s.s.id); matched += r.matched; entries += r.entries; }
  return { statements: open.length, matched, entries };
}

export async function unmatchLine(ctx: Ctx, lineId: number) {
  requirePermission(ctx, "cm.manage");
  try {
    return await ctx.db.transaction(async (tx) => {
      const { l } = await loadStmtLine(tx, ctx, lineId);
      assert(l.status === "reconciled", "This line is not reconciled.");
      assert(!l.createdJournalId, "This line created its own journal. Reverse that journal instead of unmatching.");
      await tx.update(bankStatementLines).set({ status: "unreconciled", journalLineId: null, reconciledBy: null, reconciledAt: null }).where(eq(bankStatementLines.id, lineId));
      await audit(tx, ctx, { entity: "bank_statement_line", entityId: lineId, action: "unreconcile", oldValues: { journalLineId: l.journalLineId } });
    });
  } catch (e) { translateDbError(e); }
}

/** For items only on the statement (bank charges, profit on deposit…): post a journal and reconcile the line to it. */
export async function createEntryFromLine(ctx: Ctx, lineId: number, input: { accountId: number; departmentId?: number | null; description?: string }) {
  requirePermission(ctx, "cm.manage");
  try {
    return await ctx.db.transaction(async (tx) => {
      const { l, bank } = await loadStmtLine(tx, ctx, lineId);
      assert(l.status === "unreconciled", "This line is already reconciled.");
      assert(input.accountId !== bank.glAccountId, "Choose the other side of the entry, not the bank account.");
      const amt = D(l.amount).abs().toFixed(2);
      const inflow = D(l.amount).gt(0);
      const desc = input.description?.trim() || l.description;
      const j = await postSystemJournal(tx, ctx, {
        source: "cash", journalDate: l.txnDate, description: `Bank entry: ${desc}`, sourceDocType: "bank_statement_line", sourceDocId: l.id, sourceDocNo: l.reference,
        lines: [
          { accountId: bank.glAccountId, debit: inflow ? amt : 0, credit: inflow ? 0 : amt, description: desc },
          { accountId: input.accountId, debit: inflow ? 0 : amt, credit: inflow ? amt : 0, departmentId: input.departmentId ?? null, description: desc },
        ],
      });
      const [bankLine] = await tx.select().from(journalLines).where(and(eq(journalLines.journalId, j.id), eq(journalLines.accountId, bank.glAccountId)));
      await tx.update(bankStatementLines).set({ status: "reconciled", journalLineId: bankLine.id, createdJournalId: j.id, reconciledBy: ctx.userId, reconciledAt: new Date() })
        .where(eq(bankStatementLines.id, lineId));
      await audit(tx, ctx, { entity: "bank_statement_line", entityId: lineId, action: "create_entry", newValues: { journal: j.number, accountId: input.accountId } });
      return j.id;
    });
  } catch (e) { translateDbError(e); }
}

// ───────────────────────────── Transfers ─────────────────────────────
export async function createTransfer(ctx: Ctx, input: { fromBankId: number; toBankId: number; date: string; amount: string; reference?: string | null }) {
  requirePermission(ctx, "cm.manage");
  const amount = round2(input.amount);
  assert(amount.gt(0), "Enter an amount more than zero.");
  assert(input.fromBankId !== input.toBankId, "Choose two different accounts.");
  try {
    return await ctx.db.transaction(async (tx) => {
      const from = await loadBank(tx, ctx, input.fromBankId), to = await loadBank(tx, ctx, input.toBankId);
      assert(from.glAccountId !== to.glAccountId, "Both accounts post to the same GL account; a transfer between them has no accounting effect.");
      const fy = await fiscalYearForDate(tx, ctx.companyId, input.date);
      const number = await nextNumber(tx, ctx.companyId, "bank_transfer", fy.taxYear);
      const desc = `Transfer ${number}: ${from.name} → ${to.name}`;
      const j = await postSystemJournal(tx, ctx, {
        source: "cash", journalDate: input.date, description: desc, sourceDocType: "bank_transfer", sourceDocNo: number,
        lines: [{ accountId: to.glAccountId, debit: amount.toFixed(2), description: desc }, { accountId: from.glAccountId, credit: amount.toFixed(2), description: desc }],
      });
      const [t] = await tx.insert(bankTransfers).values({
        companyId: ctx.companyId, number, fromBankId: from.id, toBankId: to.id, transferDate: input.date, amount: amount.toFixed(2),
        reference: input.reference || null, journalId: j.id, createdBy: ctx.userId,
      }).returning();
      await audit(tx, ctx, { entity: "bank_transfer", entityId: t.id, action: "post", newValues: { ...input, number } });
      return t.id;
    });
  } catch (e) { translateDbError(e); }
}

export async function listTransfers(ctx: Ctx) {
  return ctx.db.select().from(bankTransfers).where(eq(bankTransfers.companyId, ctx.companyId)).orderBy(desc(bankTransfers.transferDate), desc(bankTransfers.id));
}

// ───────────────────────────── Position and reconciliation statement ─────────────────────────────
async function glBalance(tx: Tx, ctx: Ctx, glAccountId: number, asOf: string) {
  const [r] = await tx.select({ b: sql<string>`coalesce(sum(${journalLines.debit} - ${journalLines.credit}), 0)` }).from(journalLines)
    .innerJoin(journals, eq(journals.id, journalLines.journalId))
    .where(and(eq(journals.companyId, ctx.companyId), postedFilter(), eq(journalLines.accountId, glAccountId), lte(journals.journalDate, asOf)));
  return D(r.b);
}

/**
 * Bank reconciliation statement at a date, against the latest bank statement on or before it:
 *   statement balance + deposits in transit − unpresented payments  =  book balance + statement-only receipts − statement-only charges
 * A ledger line counts as cleared only if it is matched to a line of a statement dated on or before `asOf`.
 */
export async function bankReconciliation(ctx: Ctx, bankAccountId: number, asOf: string) {
  const tx = ctx.db as unknown as Tx;
  const bank = await loadBank(tx, ctx, bankAccountId);
  const [last] = await tx.select().from(bankStatements).where(and(eq(bankStatements.bankAccountId, bankAccountId), lte(bankStatements.statementDate, asOf)))
    .orderBy(desc(bankStatements.statementDate)).limit(1);
  const book = await glBalance(tx, ctx, bank.glAccountId, asOf);
  const cutoff = last?.statementDate ?? "1900-01-01";
  const bookLines = await tx.select({
    id: journalLines.id, journalId: journals.id, number: journals.number, date: journals.journalDate, description: journals.description,
    amount: sql<string>`${journalLines.debit} - ${journalLines.credit}`,
  }).from(journalLines).innerJoin(journals, eq(journals.id, journalLines.journalId))
    .leftJoin(bankStatementLines, eq(bankStatementLines.journalLineId, journalLines.id))
    .leftJoin(bankStatements, eq(bankStatements.id, bankStatementLines.statementId))
    .where(and(eq(journals.companyId, ctx.companyId), postedFilter(), eq(journalLines.accountId, bank.glAccountId), lte(journals.journalDate, asOf),
      or(isNull(bankStatementLines.id), sql`${bankStatements.statementDate} > ${cutoff}`)))
    .orderBy(asc(journals.journalDate));
  const stmtOnly = await tx.select({ l: bankStatementLines, statementNo: bankStatements.statementNo }).from(bankStatementLines)
    .innerJoin(bankStatements, eq(bankStatements.id, bankStatementLines.statementId))
    .where(and(eq(bankStatements.bankAccountId, bankAccountId), eq(bankStatementLines.status, "unreconciled"), lte(bankStatements.statementDate, cutoff)))
    .orderBy(asc(bankStatementLines.txnDate));
  const depositsInTransit = bookLines.filter((b) => D(b.amount).gt(0));
  const unpresented = bookLines.filter((b) => D(b.amount).lt(0));
  const statementBalance = D(last?.closingBalance ?? 0);
  const adjustedBank = statementBalance.plus(sum(depositsInTransit.map((d) => d.amount))).plus(sum(unpresented.map((u) => u.amount)));
  const stmtReceipts = stmtOnly.filter((s) => D(s.l.amount).gt(0)), stmtCharges = stmtOnly.filter((s) => D(s.l.amount).lt(0));
  const adjustedBook = book.plus(sum(stmtOnly.map((s) => s.l.amount)));
  return {
    bank, asOf, lastStatement: last ?? null, statementBalance: statementBalance.toFixed(2), bookBalance: book.toFixed(2),
    depositsInTransit, unpresented, stmtReceipts, stmtCharges,
    adjustedBank: adjustedBank.toFixed(2), adjustedBook: adjustedBook.toFixed(2), difference: adjustedBank.minus(adjustedBook).toFixed(2),
  };
}

export async function cashPosition(ctx: Ctx, asOf: string) {
  const tx = ctx.db as unknown as Tx;
  const banks = await listBanks(ctx);
  return Promise.all(banks.map(async ({ b, glCode, glName }) => {
    const [last] = await tx.select().from(bankStatements).where(and(eq(bankStatements.bankAccountId, b.id), lte(bankStatements.statementDate, asOf)))
      .orderBy(desc(bankStatements.statementDate)).limit(1);
    const [open] = await tx.select({ n: sql<number>`count(*)::int` }).from(bankStatementLines).innerJoin(bankStatements, eq(bankStatements.id, bankStatementLines.statementId))
      .where(and(eq(bankStatements.bankAccountId, b.id), eq(bankStatementLines.status, "unreconciled")));
    return { bank: b, glCode, glName, book: (await glBalance(tx, ctx, b.glAccountId, asOf)).toFixed(2), lastStatement: last ?? null, unreconciled: open.n };
  }));
}

/** Month-end checklist item 4: every bank with ledger activity has a statement through period end, fully reconciled. */
export async function reconciliationStatus(ctx: Ctx, periodStart: string, periodEnd: string) {
  const tx = ctx.db as unknown as Tx;
  const banks = await listBanks(ctx);
  const problems: string[] = [];
  for (const { b } of banks) {
    const [act] = await tx.select({ n: sql<number>`count(*)::int` }).from(journalLines).innerJoin(journals, eq(journals.id, journalLines.journalId))
      .where(and(eq(journals.companyId, ctx.companyId), postedFilter(), eq(journalLines.accountId, b.glAccountId), lte(journals.journalDate, periodEnd),
        sql`${journals.journalDate} >= ${periodStart}`));
    if (!act.n) continue;
    const [st] = await tx.select().from(bankStatements).where(and(eq(bankStatements.bankAccountId, b.id), sql`${bankStatements.statementDate} >= ${periodEnd}`)).limit(1);
    const [open] = await tx.select({ n: sql<number>`count(*)::int` }).from(bankStatementLines).innerJoin(bankStatements, eq(bankStatements.id, bankStatementLines.statementId))
      .where(and(eq(bankStatements.bankAccountId, b.id), eq(bankStatementLines.status, "unreconciled"), lte(bankStatementLines.txnDate, periodEnd)));
    if (!st) problems.push(`${b.name}: no statement up to ${periodEnd}`);
    else if (open.n) problems.push(`${b.name}: ${open.n} statement line(s) not reconciled`);
  }
  return { ok: problems.length === 0, problems };
}

