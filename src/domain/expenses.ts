/**
 * Staff expense claims and advances.
 *   Advance      Dr employee advances (1130) / Cr bank
 *   Claim        on approval: Dr expense / Cr advance used, Cr other payables (2050)
 *   Reimburse    Dr other payables / Cr bank
 *   Return       Dr bank / Cr employee advances
 * Category limits and receipt rules are checked when the claim is submitted.
 */
import { clearSignOffs, signOff } from "./workflow";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { accounts, bankAccounts, employeeAdvances, expenseCategories, expenseClaimLines, expenseClaims, users } from "@/db/schema";
import type { Tx } from "@/db/client";
import type { Ctx } from "./core/context";
import { assert, translateDbError } from "./core/errors";
import { audit } from "./core/audit";
import { notifyDeclined } from "./notifications";
import { nextNumber } from "./core/sequences";
import { requirePermission } from "./core/permissions";
import { isDate } from "./core/dates";
import { D, formatMoney, round2, sum } from "./money";
import { fiscalYearForDate } from "./gl/periods";
import { postSystemJournal } from "./gl/journals";

const ADVANCES = "1130", CLAIMS_PAYABLE = "2050";
const amountOk = (v?: string | null) => /^\d+(\.\d{1,2})?$/.test(v?.trim() ?? "") && D(v).gt(0);

export async function listExpenseCategories(ctx: Ctx) {
  return ctx.db.select({ c: expenseCategories, account: accounts }).from(expenseCategories).innerJoin(accounts, eq(accounts.id, expenseCategories.accountId))
    .where(eq(expenseCategories.companyId, ctx.companyId)).orderBy(asc(expenseCategories.name));
}
export async function saveExpenseCategory(ctx: Ctx, i: { id?: number | null; name: string; accountId: number; lineLimit?: string | null; receiptAbove?: string | null; isActive: boolean }) {
  requirePermission(ctx, "master.edit");
  assert(i.name?.trim(), "Give the category a name.");
  for (const v of [i.lineLimit, i.receiptAbove]) assert(!v || /^\d+(\.\d{1,2})?$/.test(v), "Limits must be plain amounts.");
  try {
    return await ctx.db.transaction(async (tx) => {
      const [a] = await tx.select().from(accounts).where(and(eq(accounts.id, i.accountId || 0), eq(accounts.companyId, ctx.companyId)));
      assert(a && ["operating_expense", "cost_of_sales"].includes(a.class), "Choose an expense account.");
      const v = { name: i.name.trim(), accountId: a.id, lineLimit: i.lineLimit || null, receiptAbove: i.receiptAbove || null, isActive: i.isActive };
      const [row] = i.id ? await tx.update(expenseCategories).set(v).where(and(eq(expenseCategories.id, i.id), eq(expenseCategories.companyId, ctx.companyId))).returning()
        : await tx.insert(expenseCategories).values({ ...v, companyId: ctx.companyId }).returning();
      await audit(tx, ctx, { entity: "expense_category", entityId: row.id, action: i.id ? "update" : "create", newValues: row });
      return row.id;
    });
  } catch (e) { translateDbError(e); }
}

export interface ClaimInput { employee: string; departmentId?: number | null; projectId?: number | null; purpose: string; claimDate: string; advanceId?: number | null; lines: { expenseDate: string; categoryId: number; description: string; receiptNo?: string | null; amount: string }[] }

async function load(tx: Tx, ctx: Ctx, id: number) {
  const [c] = await tx.select().from(expenseClaims).where(and(eq(expenseClaims.id, id), eq(expenseClaims.companyId, ctx.companyId))).for("update");
  assert(c, "Expense claim not found.");
  return c;
}

export async function saveClaim(ctx: Ctx, input: ClaimInput, id?: number) {
  requirePermission(ctx, "expense.enter");
  assert(input.employee?.trim(), "Enter the employee's name."); assert(input.purpose?.trim(), "Say what the expenses were for."); assert(isDate(input.claimDate), "Enter the claim date.");
  const given = input.lines.filter((l) => l.amount || l.description?.trim());
  assert(given.length, "Add at least one expense.");
  try {
    return await ctx.db.transaction(async (tx) => {
      const cats = await tx.select().from(expenseCategories).where(eq(expenseCategories.companyId, ctx.companyId));
      const lines = given.map((l, i) => {
        const n = `Line ${i + 1}`, c = cats.find((x) => x.id === l.categoryId && x.isActive);
        assert(c, `${n}: choose a category.`); assert(isDate(l.expenseDate), `${n}: enter the date spent.`);
        assert(l.expenseDate <= input.claimDate, `${n}: the expense is dated after the claim.`);
        assert(l.description?.trim(), `${n}: describe the expense.`); assert(amountOk(l.amount), `${n}: enter an amount above zero.`);
        assert(!c.lineLimit || D(l.amount).lte(c.lineLimit), `${n}: ${c.name} is limited to Rs ${formatMoney(c.lineLimit)}.`);
        assert(c.receiptAbove == null || D(l.amount).lt(c.receiptAbove) || l.receiptNo?.trim(), `${n}: ${c.name} of Rs ${formatMoney(c.receiptAbove)} or more needs a receipt number.`);
        return { lineNo: i + 1, expenseDate: l.expenseDate, categoryId: c.id, description: l.description.trim(), receiptNo: l.receiptNo?.trim() || null, amount: D(l.amount).toFixed(2) };
      });
      // The same receipt cannot be claimed twice.
      const nos = lines.map((l) => l.receiptNo).filter((x): x is string => !!x);
      assert(new Set(nos).size === nos.length, "The same receipt number appears twice on this claim.");
      if (nos.length) {
        const dup = await tx.select({ no: expenseClaimLines.receiptNo, amount: expenseClaimLines.amount, claim: expenseClaims.number, id: expenseClaims.id, status: expenseClaims.status }).from(expenseClaimLines).innerJoin(expenseClaims, eq(expenseClaims.id, expenseClaimLines.claimId))
          .where(and(eq(expenseClaims.companyId, ctx.companyId), inArray(expenseClaimLines.receiptNo, nos)));
        const hit = dup.find((d) => d.id !== id && d.status !== "rejected" && lines.some((l) => l.receiptNo === d.no && l.amount === d.amount));
        assert(!hit, `Receipt ${hit?.no} for the same amount is already on ${hit?.claim}.`);
      }
      if (input.advanceId) {
        const [a] = await tx.select().from(employeeAdvances).where(and(eq(employeeAdvances.id, input.advanceId), eq(employeeAdvances.companyId, ctx.companyId)));
        assert(a && D(a.amount).gt(a.settled), "That advance is already settled.");
        assert(a.employee.toLowerCase() === input.employee.trim().toLowerCase(), `That advance belongs to ${a.employee}.`);
      }
      const v = { employee: input.employee.trim(), departmentId: input.departmentId ?? null, projectId: input.projectId ?? null, purpose: input.purpose.trim(), claimDate: input.claimDate, advanceId: input.advanceId ?? null, total: sum(lines.map((l) => l.amount)).toFixed(2) };
      let claimId = id;
      if (claimId) {
        const old = await load(tx, ctx, claimId); assert(["draft", "rejected"].includes(old.status), "Only a draft or returned claim can be edited.");
        await tx.update(expenseClaims).set({ ...v, status: "draft" }).where(eq(expenseClaims.id, claimId));
        await tx.delete(expenseClaimLines).where(eq(expenseClaimLines.claimId, claimId));
        await audit(tx, ctx, { entity: "expense_claim", entityId: claimId, action: "update", oldValues: old, newValues: { ...old, ...v } });
      } else {
        const fy = await fiscalYearForDate(tx, ctx.companyId, input.claimDate), number = await nextNumber(tx, ctx.companyId, "expense_claim", fy.taxYear);
        [{ id: claimId }] = await tx.insert(expenseClaims).values({ ...v, companyId: ctx.companyId, number, createdBy: ctx.userId }).returning({ id: expenseClaims.id });
        await audit(tx, ctx, { entity: "expense_claim", entityId: claimId, action: "create", newValues: { number, ...v } });
      }
      await tx.insert(expenseClaimLines).values(lines.map((l) => ({ ...l, claimId: claimId! })));
      return claimId;
    });
  } catch (e) { translateDbError(e); }
}

export async function submitClaim(ctx: Ctx, id: number) {
  requirePermission(ctx, "expense.enter");
  return ctx.db.transaction(async (tx) => {
    const c = await load(tx, ctx, id); assert(c.status === "draft", "Only a draft claim can be submitted.");
    await tx.update(expenseClaims).set({ status: "submitted", decisionNote: null }).where(eq(expenseClaims.id, id));
    await audit(tx, ctx, { entity: "expense_claim", entityId: id, action: "submit", newValues: { number: c.number, total: c.total } });
  });
}

export async function decideClaim(ctx: Ctx, id: number, approve: boolean, note?: string) {
  requirePermission(ctx, "expense.approve");
  try {
    return await ctx.db.transaction(async (tx) => {
      const c = await load(tx, ctx, id); assert(c.status === "submitted", "Only a submitted claim can be decided.");
      assert(c.createdBy !== ctx.userId, "You entered this claim, so someone else must decide it.");
      if (!approve) {
        assert(note?.trim(), "Say why it is being returned.");
        await tx.update(expenseClaims).set({ status: "rejected", decisionNote: note }).where(eq(expenseClaims.id, id));
        await clearSignOffs(tx, ctx, "expense", id);
      } else {
        if (!(await signOff(tx, ctx, { document: "expense", id, entity: "expense_claim", amount: c.total, departmentId: c.departmentId }))) return;
        const lines = await tx.select({ l: expenseClaimLines, c: expenseCategories }).from(expenseClaimLines).innerJoin(expenseCategories, eq(expenseCategories.id, expenseClaimLines.categoryId)).where(eq(expenseClaimLines.claimId, id)).orderBy(asc(expenseClaimLines.lineNo));
        let used = D(0);
        if (c.advanceId) {
          const [a] = await tx.select().from(employeeAdvances).where(eq(employeeAdvances.id, c.advanceId)).for("update");
          const left = D(a.amount).minus(a.settled); used = left.lt(c.total) ? left : D(c.total);
          await tx.update(employeeAdvances).set({ settled: D(a.settled).plus(used).toFixed(2) }).where(eq(employeeAdvances.id, a.id));
        }
        const due = D(c.total).minus(used);
        const j = await postSystemJournal(tx, ctx, {
          journalDate: c.claimDate, source: "expense", description: `Expense claim ${c.number}: ${c.employee}, ${c.purpose}`, sourceDocType: "expense_claim", sourceDocId: id, sourceDocNo: c.number, projectId: c.projectId,
          lines: [...lines.map(({ l, c: cat }) => ({ accountId: cat.accountId, debit: l.amount, description: l.description, departmentId: c.departmentId })),
            { accountCode: ADVANCES, credit: used.toFixed(2), description: `Advance used by ${c.employee}` }, { accountCode: CLAIMS_PAYABLE, credit: due.toFixed(2), description: `Owed to ${c.employee}` }],
        });
        await tx.update(expenseClaims).set({ status: due.isZero() ? "paid" : "approved", paidOn: due.isZero() ? c.claimDate : null, advanceUsed: used.toFixed(2), approvedBy: ctx.userId, journalId: j.id, decisionNote: note ?? null }).where(eq(expenseClaims.id, id));
      }
      await audit(tx, ctx, { entity: "expense_claim", entityId: id, action: approve ? "approve" : "reject", newValues: { number: c.number, total: c.total }, reason: note });
      if (!approve) await notifyDeclined(tx, ctx, { to: c.createdBy, what: `Expense claim ${c.number}`, reason: note, href: `/ap/expenses/${id}` });
    });
  } catch (e) { translateDbError(e); }
}

const bankOf = async (tx: Tx, ctx: Ctx, id?: number | null) => {
  const [b] = await tx.select().from(bankAccounts).where(and(eq(bankAccounts.id, id ?? 0), eq(bankAccounts.companyId, ctx.companyId)));
  assert(b, "Choose the bank account."); return b;
};

export async function payClaim(ctx: Ctx, id: number, input: { date: string; bankAccountId: number }) {
  requirePermission(ctx, "expense.pay"); assert(isDate(input.date), "Enter the payment date.");
  try {
    return await ctx.db.transaction(async (tx) => {
      const c = await load(tx, ctx, id); assert(c.status === "approved", "Only an approved claim can be paid."); assert(input.date >= c.claimDate, "It cannot be paid before the claim date.");
      const b = await bankOf(tx, ctx, input.bankAccountId), due = D(c.total).minus(c.advanceUsed).toFixed(2);
      const j = await postSystemJournal(tx, ctx, { journalDate: input.date, source: "expense", description: `Reimbursement of ${c.number}: ${c.employee}`, sourceDocType: "expense_claim", sourceDocId: id, sourceDocNo: c.number,
        lines: [{ accountCode: CLAIMS_PAYABLE, debit: due, description: c.employee }, { accountId: b.glAccountId, credit: due, description: `${c.number} ${c.employee}` }] });
      await tx.update(expenseClaims).set({ status: "paid", paidOn: input.date, paymentJournalId: j.id }).where(eq(expenseClaims.id, id));
      await audit(tx, ctx, { entity: "expense_claim", entityId: id, action: "pay", newValues: { number: c.number, amount: due, journal: j.number } });
    });
  } catch (e) { translateDbError(e); }
}

export async function giveAdvance(ctx: Ctx, input: { employee: string; purpose: string; date: string; amount: string; bankAccountId: number }) {
  requirePermission(ctx, "expense.pay");
  assert(input.employee?.trim(), "Enter the employee's name."); assert(input.purpose?.trim(), "Say what the advance is for."); assert(isDate(input.date), "Enter the date."); assert(amountOk(input.amount), "Enter an amount above zero.");
  try {
    return await ctx.db.transaction(async (tx) => {
      const b = await bankOf(tx, ctx, input.bankAccountId), fy = await fiscalYearForDate(tx, ctx.companyId, input.date), number = await nextNumber(tx, ctx.companyId, "employee_advance", fy.taxYear);
      const amount = D(input.amount).toFixed(2);
      const [a] = await tx.insert(employeeAdvances).values({ companyId: ctx.companyId, number, employee: input.employee.trim(), purpose: input.purpose.trim(), advanceDate: input.date, amount, createdBy: ctx.userId }).returning();
      const j = await postSystemJournal(tx, ctx, { journalDate: input.date, source: "expense", description: `Advance ${number} to ${a.employee}: ${a.purpose}`, sourceDocType: "employee_advance", sourceDocId: a.id, sourceDocNo: number,
        lines: [{ accountCode: ADVANCES, debit: amount, description: a.employee }, { accountId: b.glAccountId, credit: amount, description: number }] });
      await tx.update(employeeAdvances).set({ journalId: j.id }).where(eq(employeeAdvances.id, a.id));
      await audit(tx, ctx, { entity: "employee_advance", entityId: a.id, action: "create", newValues: { number, employee: a.employee, amount } });
      return a.id;
    });
  } catch (e) { translateDbError(e); }
}

export async function returnAdvance(ctx: Ctx, id: number, input: { date: string; amount: string; bankAccountId: number }) {
  requirePermission(ctx, "expense.pay"); assert(isDate(input.date), "Enter the date."); assert(amountOk(input.amount), "Enter an amount above zero.");
  try {
    return await ctx.db.transaction(async (tx) => {
      const [a] = await tx.select().from(employeeAdvances).where(and(eq(employeeAdvances.id, id), eq(employeeAdvances.companyId, ctx.companyId))).for("update");
      assert(a, "Advance not found."); assert(input.date >= a.advanceDate, "It cannot be returned before it was given.");
      const left = D(a.amount).minus(a.settled), amt = round2(input.amount); assert(amt.lte(left), `Only Rs ${formatMoney(left)} is outstanding.`);
      const b = await bankOf(tx, ctx, input.bankAccountId);
      const j = await postSystemJournal(tx, ctx, { journalDate: input.date, source: "expense", description: `Advance ${a.number} returned by ${a.employee}`, sourceDocType: "employee_advance", sourceDocId: id, sourceDocNo: a.number,
        lines: [{ accountId: b.glAccountId, debit: amt.toFixed(2), description: a.number }, { accountCode: ADVANCES, credit: amt.toFixed(2), description: a.employee }] });
      await tx.update(employeeAdvances).set({ settled: D(a.settled).plus(amt).toFixed(2) }).where(eq(employeeAdvances.id, id));
      await audit(tx, ctx, { entity: "employee_advance", entityId: id, action: "settlement", newValues: { number: a.number, amount: amt.toFixed(2), journal: j.number } });
    });
  } catch (e) { translateDbError(e); }
}

export const listAdvances = (ctx: Ctx) => ctx.db.select().from(employeeAdvances).where(eq(employeeAdvances.companyId, ctx.companyId)).orderBy(desc(employeeAdvances.id));
export const listClaims = (ctx: Ctx) => ctx.db.select({ c: expenseClaims, by: users.name }).from(expenseClaims).innerJoin(users, eq(users.id, expenseClaims.createdBy)).where(eq(expenseClaims.companyId, ctx.companyId)).orderBy(desc(expenseClaims.id));
export async function getClaim(ctx: Ctx, id: number) {
  const [r] = await ctx.db.select({ c: expenseClaims, by: users.name }).from(expenseClaims).innerJoin(users, eq(users.id, expenseClaims.createdBy)).where(and(eq(expenseClaims.id, id), eq(expenseClaims.companyId, ctx.companyId)));
  if (!r) return null;
  const lines = await ctx.db.select({ l: expenseClaimLines, category: expenseCategories.name }).from(expenseClaimLines).innerJoin(expenseCategories, eq(expenseCategories.id, expenseClaimLines.categoryId)).where(eq(expenseClaimLines.claimId, id)).orderBy(asc(expenseClaimLines.lineNo));
  return { ...r, lines };
}
