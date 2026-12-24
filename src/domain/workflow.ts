/**
 * Approval limits, extra signatures and delegation, on top of the rule that nobody approves their own work.
 *   level  a further signature is needed at or above an amount (optionally one department, one person)
 *   limit  the most one person may approve
 * With no rules set, one approver is enough, as before.
 */
import { and, asc, eq, gte, inArray, lte, or, sql } from "drizzle-orm";
import { apPayments, approvalDelegations, approvalRules, approvalSteps, auditLog, departments, expenseClaims, journalLines, journals, parties, purchaseOrders, stockDocs, users } from "@/db/schema";
import type { Tx } from "@/db/client";
import type { Ctx } from "./core/context";
import { assert } from "./core/errors";
import { audit } from "./core/audit";
import { requirePermission } from "./core/permissions";
import { daysBetween, isDate } from "./core/dates";
import { D, formatMoney } from "./money";

export const DOCUMENTS = { journal: "Journals", payment: "Supplier payments", purchase_order: "Purchase orders", expense: "Expense claims", stock: "Stock entries" } as const;
export type Doc = keyof typeof DOCUMENTS;
const isDoc = (d: string): d is Doc => Object.hasOwn(DOCUMENTS, d);
const todayIso = () => new Date().toISOString().slice(0, 10);

type Rule = typeof approvalRules.$inferSelect;
const applies = (r: Rule, amount: string, departmentId?: number | null) => r.kind === "level" && D(amount).gte(r.amount) && (!r.departmentId || r.departmentId === departmentId);

/** Record this person's signature. Returns true when no more are needed and the document can be approved. */
export async function signOff(tx: Tx, ctx: Ctx, d: { document: Doc; id: number; entity: string; amount: string; departmentId?: number | null }): Promise<boolean> {
  const rules = await tx.select().from(approvalRules).where(and(eq(approvalRules.companyId, ctx.companyId), eq(approvalRules.document, d.document), eq(approvalRules.isActive, true))).orderBy(asc(approvalRules.level), asc(approvalRules.id));
  if (!rules.length) return true;
  const caps = rules.filter((r) => r.kind === "limit" && r.userId === ctx.userId), cap = caps.length ? caps.map((r) => D(r.amount)).reduce((a, b) => (a.lt(b) ? a : b)) : null;
  assert(!cap || cap.gte(d.amount), `This is Rs ${formatMoney(d.amount)}, above your approval limit of Rs ${formatMoney(cap ?? 0)}. Someone with a higher limit must approve it.`, "forbidden");
  const levels = [...new Set(rules.filter((r) => applies(r, d.amount, d.departmentId)).map((r) => r.level))];
  if (!levels.length) return true;
  const done = await tx.select().from(approvalSteps).where(and(eq(approvalSteps.companyId, ctx.companyId), eq(approvalSteps.document, d.document), eq(approvalSteps.documentId, d.id)));
  assert(!done.some((s) => s.userId === ctx.userId), "You have already signed this. The next signature must be someone else's.");
  const next = levels.find((l) => !done.some((s) => s.level === l)); if (next === undefined) return true;
  // At one level, any one of the people named there may sign.
  const named = rules.filter((r) => r.level === next && applies(r, d.amount, d.departmentId)), ids = named.map((r) => r.userId).filter((x): x is number => !!x);
  let onBehalfOf: number | null = null;
  if (ids.length === named.length && !ids.includes(ctx.userId)) {
    const today = todayIso(), [stand] = await tx.select().from(approvalDelegations).where(and(eq(approvalDelegations.companyId, ctx.companyId), eq(approvalDelegations.toUserId, ctx.userId), inArray(approvalDelegations.fromUserId, ids), lte(approvalDelegations.startDate, today), gte(approvalDelegations.endDate, today)));
    if (!stand) {
      const who = await tx.select({ name: users.name }).from(users).where(inArray(users.id, ids));
      assert(false, `Signature ${levels.indexOf(next) + 1} of ${levels.length} must come from ${who.map((w) => w.name).join(" or ")}.`, "forbidden");
    }
    onBehalfOf = stand!.fromUserId;
  }
  await tx.insert(approvalSteps).values({ companyId: ctx.companyId, document: d.document, documentId: d.id, level: next, userId: ctx.userId, onBehalfOf });
  const left = levels.length - done.filter((s) => levels.includes(s.level)).length - 1;
  if (left > 0) await audit(tx, ctx, { entity: d.entity, entityId: d.id, action: "sign", newValues: { signature: `${levels.length - left} of ${levels.length}` } });
  return left <= 0;
}

export async function clearSignOffs(tx: Tx, ctx: Ctx, document: Doc, id: number) {
  await tx.delete(approvalSteps).where(and(eq(approvalSteps.companyId, ctx.companyId), eq(approvalSteps.document, document), eq(approvalSteps.documentId, id)));
}

export async function saveRule(ctx: Ctx, i: { document: string; kind: string; level?: number; amount: string; departmentId?: number | null; userId?: number | null; slaDays?: number | null }) {
  requirePermission(ctx, "workflow.manage");
  assert(isDoc(i.document), "Choose what the rule is for."); assert(i.kind === "level" || i.kind === "limit", "Choose the kind of rule.");
  assert(D(i.amount || 0).gte(0), "The amount cannot be negative.");
  const level = i.kind === "level" ? i.level ?? 1 : 1; assert(Number.isInteger(level) && level >= 1 && level <= 9, "The signature number must be from 1 to 9.");
  if (i.kind === "limit") assert(i.userId, "Choose whose limit this is.");
  return ctx.db.transaction(async (tx) => {
    if (i.userId) { const [u] = await tx.select().from(users).where(and(eq(users.id, i.userId), eq(users.companyId, ctx.companyId))); assert(u, "User not found."); assert(["admin", "approver"].includes(u.role), `${u.name} does not have a role that can approve.`); }
    if (i.departmentId) { const [x] = await tx.select().from(departments).where(and(eq(departments.id, i.departmentId), eq(departments.companyId, ctx.companyId))); assert(x, "Department not found."); }
    const v = { document: i.document, kind: i.kind, level, amount: D(i.amount || 0).toFixed(2), departmentId: i.kind === "level" ? i.departmentId ?? null : null, userId: i.userId ?? null, slaDays: i.kind === "level" ? i.slaDays ?? null : null };
    const [r] = await tx.insert(approvalRules).values({ ...v, companyId: ctx.companyId, createdBy: ctx.userId }).returning();
    await audit(tx, ctx, { entity: "approval_rule", entityId: r.id, action: "create", newValues: { name: `${DOCUMENTS[i.document as Doc]}, ${i.kind}`, ...v } });
    return r.id;
  });
}
export async function removeRule(ctx: Ctx, id: number) {
  requirePermission(ctx, "workflow.manage");
  await ctx.db.transaction(async (tx) => {
    const [r] = await tx.update(approvalRules).set({ isActive: false }).where(and(eq(approvalRules.id, id), eq(approvalRules.companyId, ctx.companyId))).returning(); assert(r, "Rule not found.");
    await audit(tx, ctx, { entity: "approval_rule", entityId: id, action: "delete", oldValues: { document: r.document, kind: r.kind, amount: r.amount } });
  });
}
export async function listRules(ctx: Ctx) {
  return ctx.db.select({ r: approvalRules, user: users.name, department: departments.name }).from(approvalRules).leftJoin(users, eq(users.id, approvalRules.userId)).leftJoin(departments, eq(departments.id, approvalRules.departmentId))
    .where(and(eq(approvalRules.companyId, ctx.companyId), eq(approvalRules.isActive, true))).orderBy(asc(approvalRules.document), asc(approvalRules.kind), asc(approvalRules.level));
}

/** Let someone else sign for you while you are away. They still need a role that can approve, and still cannot approve their own work. */
export async function delegate(ctx: Ctx, i: { toUserId: number; startDate: string; endDate: string; reason: string }) {
  requirePermission(ctx, "payment.approve");
  assert(isDate(i.startDate) && isDate(i.endDate) && i.endDate >= i.startDate, "Enter a start date and an end date after it."); assert(i.reason?.trim(), "Give a reason."); assert(i.toUserId !== ctx.userId, "Choose someone other than yourself.");
  return ctx.db.transaction(async (tx) => {
    const [u] = await tx.select().from(users).where(and(eq(users.id, i.toUserId), eq(users.companyId, ctx.companyId), eq(users.isActive, true))); assert(u, "User not found."); assert(["admin", "approver"].includes(u.role), `${u.name} does not have a role that can approve.`);
    const [d] = await tx.insert(approvalDelegations).values({ companyId: ctx.companyId, fromUserId: ctx.userId, toUserId: u.id, startDate: i.startDate, endDate: i.endDate, reason: i.reason.trim(), createdBy: ctx.userId }).returning();
    await audit(tx, ctx, { entity: "delegation", entityId: d.id, action: "create", newValues: { name: u.name, startDate: i.startDate, endDate: i.endDate }, reason: i.reason });
    return d.id;
  });
}
export async function endDelegation(ctx: Ctx, id: number) {
  await ctx.db.transaction(async (tx) => {
    const [d] = await tx.select().from(approvalDelegations).where(and(eq(approvalDelegations.id, id), eq(approvalDelegations.companyId, ctx.companyId))); assert(d, "Delegation not found.");
    assert(d.fromUserId === ctx.userId || ctx.role === "admin", "Only the person who delegated, or an administrator, can end it.", "forbidden");
    await tx.delete(approvalDelegations).where(eq(approvalDelegations.id, id)); await audit(tx, ctx, { entity: "delegation", entityId: id, action: "delete", oldValues: { startDate: d.startDate, endDate: d.endDate } });
  });
}
export async function listDelegations(ctx: Ctx, today: string) {
  const rows = await ctx.db.select().from(approvalDelegations).where(and(eq(approvalDelegations.companyId, ctx.companyId), gte(approvalDelegations.endDate, today))).orderBy(asc(approvalDelegations.startDate));
  const names = new Map((await ctx.db.select({ id: users.id, name: users.name }).from(users).where(eq(users.companyId, ctx.companyId))).map((u) => [u.id, u.name]));
  return rows.map((d) => ({ d, from: names.get(d.fromUserId)!, to: names.get(d.toUserId)! }));
}

/** Every document waiting for approval: how long, which signature is next, and whether it is past its target. */
export async function waitingList(ctx: Ctx, today: string) {
  const co = ctx.companyId, one = (n: number) => n;
  const [js, ps, os, es, ss] = await Promise.all([
    ctx.db.select({ id: journals.id, number: journals.number, text: journals.description, amount: sql<string>`(select coalesce(sum(debit), 0) from journal_lines where journal_id = journals.id)`, by: journals.createdBy }).from(journals).where(and(eq(journals.companyId, co), eq(journals.status, "pending_approval"))),
    ctx.db.select({ id: apPayments.id, number: apPayments.number, text: parties.legalName, amount: apPayments.grossAmount, by: apPayments.createdBy }).from(apPayments).innerJoin(parties, eq(parties.id, apPayments.vendorId)).where(and(eq(apPayments.companyId, co), eq(apPayments.status, "pending_approval"))),
    ctx.db.select({ id: purchaseOrders.id, number: purchaseOrders.number, text: parties.legalName, amount: purchaseOrders.total, by: purchaseOrders.createdBy, departmentId: purchaseOrders.departmentId }).from(purchaseOrders).innerJoin(parties, eq(parties.id, purchaseOrders.vendorId)).where(and(eq(purchaseOrders.companyId, co), eq(purchaseOrders.status, "pending_approval"))),
    ctx.db.select({ id: expenseClaims.id, number: expenseClaims.number, text: expenseClaims.purpose, amount: expenseClaims.total, by: expenseClaims.createdBy, departmentId: expenseClaims.departmentId }).from(expenseClaims).where(and(eq(expenseClaims.companyId, co), eq(expenseClaims.status, "submitted"))),
    ctx.db.select({ id: stockDocs.id, number: stockDocs.number, text: stockDocs.reason, amount: sql<string>`coalesce(${stockDocs.amount}, 0)`, by: stockDocs.createdBy, departmentId: stockDocs.departmentId }).from(stockDocs).where(and(eq(stockDocs.companyId, co), eq(stockDocs.status, "pending_approval"))),
  ]);
  type W = { id: number; number: string; text?: string; amount: string; by: number; departmentId?: number | null; document: Doc; entity: string; href: string };
  const all: W[] = [
    ...js.map((x) => ({ ...x, document: "journal" as const, entity: "journal", href: `/gl/journals/${one(x.id)}` })), ...ps.map((x) => ({ ...x, document: "payment" as const, entity: "ap_payment", href: `/ap/payments/${x.id}` })),
    ...os.map((x) => ({ ...x, document: "purchase_order" as const, entity: "purchase_order", href: `/ap/orders/${x.id}` })), ...es.map((x) => ({ ...x, document: "expense" as const, entity: "expense_claim", href: `/ap/expenses/${x.id}` })),
    ...ss.map((x) => ({ ...x, document: "stock" as const, entity: "stock_doc", href: `/inv/entries/${x.id}` })),
  ];
  if (!all.length) return [];
  const rules = (await listRules(ctx)), steps = await ctx.db.select().from(approvalSteps).where(eq(approvalSteps.companyId, co));
  const names = new Map((await ctx.db.select({ id: users.id, name: users.name }).from(users).where(eq(users.companyId, co))).map((u) => [u.id, u.name]));
  const standFor = (await ctx.db.select({ id: approvalDelegations.fromUserId }).from(approvalDelegations).where(and(eq(approvalDelegations.companyId, co), eq(approvalDelegations.toUserId, ctx.userId), lte(approvalDelegations.startDate, today), gte(approvalDelegations.endDate, today)))).map((d) => d.id);
  // Waiting since it was last sent for approval (or created, for documents that go straight there).
  const sent = await ctx.db.select({ entity: auditLog.entity, id: auditLog.entityId, at: sql<string>`max(${auditLog.at})` }).from(auditLog)
    .where(and(eq(auditLog.companyId, co), inArray(auditLog.action, ["submit", "create"]), or(...(["journal", "ap_payment", "purchase_order", "expense_claim", "stock_doc"].map((e) => and(eq(auditLog.entity, e), inArray(auditLog.entityId, [-1, ...all.filter((a) => a.entity === e).map((a) => a.id)]))))))).groupBy(auditLog.entity, auditLog.entityId);
  return all.map((w) => {
    const levels = [...new Set(rules.filter(({ r }) => r.document === w.document && applies(r, w.amount, w.departmentId)).map(({ r }) => r.level))], signed = steps.filter((s) => s.document === w.document && s.documentId === w.id);
    const next = levels.find((l) => !signed.some((s) => s.level === l)), at = rules.filter(({ r }) => r.document === w.document && r.level === next && applies(r, w.amount, w.departmentId));
    const since = sent.find((s) => s.entity === w.entity && s.id === w.id)?.at, days = since ? Math.max(0, daysBetween(new Date(since).toISOString().slice(0, 10), today)) : 0, sla = at.map(({ r }) => r.slaDays).find((x) => x != null) ?? null;
    const who = at.map((x) => x.user).filter(Boolean).join(" or "), ids = at.map(({ r }) => r.userId).filter((x): x is number => !!x);
    // The same checks as signOff, so a screen can say beforehand why this person cannot sign.
    const blocked = w.by === ctx.userId ? "You prepared this, so someone else must approve it"
      : rules.some(({ r }) => r.document === w.document && r.kind === "limit" && r.userId === ctx.userId && D(r.amount).lt(w.amount)) ? "Above your approval limit"
      : signed.some((s) => s.userId === ctx.userId) ? "You have signed. Someone else signs next"
      : ids.length && ids.length === at.length && !ids.some((x) => x === ctx.userId || standFor.includes(x)) ? `Waiting for ${who}` : null;
    return { ...w, blocked, last: signed.length + 1 >= levels.length, preparedBy: names.get(w.by)!, signature: levels.length ? `${signed.length + 1} of ${levels.length}` : "1 of 1", next: who || "Any approver", days, sla, late: sla != null && days > sla };
  }).sort((a, b) => Number(b.late) - Number(a.late) || b.days - a.days);
}
