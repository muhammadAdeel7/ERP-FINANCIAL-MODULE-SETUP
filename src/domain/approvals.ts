/**
 * Approvals: a two-person check on changes that are hard to undo.
 *  - Closing or reopening an accounting period
 *  - Unlocking a filed or locked tax return so it can be amended
 * Anyone allowed to ask raises a request with a reason; an administrator approves or rejects it, and the
 * change happens only on approval. The approver must be a different person, except when the company has a
 * single active administrator (then self-approval is allowed and logged as such).
 */
import { and, desc, eq, sql } from "drizzle-orm";
import { approvalRequests, periods, users } from "@/db/schema";
import type { Ctx } from "./core/context";
import { assert } from "./core/errors";
import { audit } from "./core/audit";
import { notifyDeclined } from "./notifications";
import { can, requirePermission } from "./core/permissions";
import { closePeriod, getTaxPeriodStatus, reopenPeriod, unlockTaxPeriod } from "./gl/periods";

export type ApprovalKind = "period_close" | "period_reopen" | "tax_unlock";
type J = "FBR" | "SRB" | "PRA" | "KPRA" | "BRA" | "ICT";

export const KIND_LABEL: Record<ApprovalKind, string> = {
  period_close: "Close period", period_reopen: "Reopen period", tax_unlock: "Unlock tax return",
};

async function pendingFor(ctx: Ctx, kind: ApprovalKind, periodId: number, j: J | null) {
  const rows = await ctx.db.select().from(approvalRequests).where(and(
    eq(approvalRequests.companyId, ctx.companyId), eq(approvalRequests.kind, kind), eq(approvalRequests.periodId, periodId), eq(approvalRequests.status, "pending")));
  return rows.find((r) => (r.jurisdiction ?? null) === j) ?? null;
}

export async function requestApproval(ctx: Ctx, input: { kind: ApprovalKind; periodId: number; jurisdiction?: J | null; reason: string }) {
  const j = input.jurisdiction ?? null;
  const reason = input.reason?.trim() ?? "";
  if (input.kind === "tax_unlock") requirePermission(ctx, "tax.file"); else requirePermission(ctx, "period.request");
  assert(reason.length >= (input.kind === "period_close" ? 3 : 10),
    input.kind === "period_close" ? "Give a short reason, e.g. \"Month-end close done\"." : "Give a reason of at least 10 characters. It is kept in the audit trail.");
  const [p] = await ctx.db.select().from(periods).where(and(eq(periods.id, input.periodId), eq(periods.companyId, ctx.companyId)));
  assert(p, "Period not found.");
  if (input.kind === "period_close") assert(p.status === "open", `${p.name} is already closed.`);
  if (input.kind === "period_reopen") assert(p.status === "closed", `${p.name} is already open.`);
  if (input.kind === "tax_unlock") {
    assert(j, "Choose the tax authority.");
    const st = await getTaxPeriodStatus(ctx.db, ctx.companyId, p.id, j);
    assert(st === "filed" || st === "locked", `The ${j} return for ${p.name} is ${st.replace("_", " ")}; only filed or locked returns need unlocking.`);
  }
  assert(!(await pendingFor(ctx, input.kind, p.id, j)), "A request for this is already waiting for approval.");
  return ctx.db.transaction(async (tx) => {
    const [r] = await tx.insert(approvalRequests).values({ companyId: ctx.companyId, kind: input.kind, periodId: p.id, jurisdiction: j, reason, requestedBy: ctx.userId }).returning();
    await audit(tx, ctx, { entity: "approval", entityId: r.id, action: "request", newValues: { kind: input.kind, period: p.name, jurisdiction: j }, reason });
    return r.id;
  });
}

async function activeAdmins(ctx: Ctx) {
  const [r] = await ctx.db.select({ n: sql<number>`count(*)::int` }).from(users)
    .where(and(eq(users.companyId, ctx.companyId), eq(users.role, "admin"), eq(users.isActive, true)));
  return r.n;
}

/** Whether this user may decide this request (UI uses it to show the buttons). */
export async function canDecide(ctx: Ctx, requestedBy: number) {
  if (!can(ctx, "approval.decide")) return false;
  return requestedBy !== ctx.userId || (await activeAdmins(ctx)) <= 1;
}

export async function decideApproval(ctx: Ctx, id: number, approve: boolean, note?: string | null) {
  requirePermission(ctx, "approval.decide");
  const [r] = await ctx.db.select().from(approvalRequests).where(and(eq(approvalRequests.id, id), eq(approvalRequests.companyId, ctx.companyId)));
  assert(r, "Request not found.");
  assert(r.status === "pending", `This request was already ${r.status}.`);
  const self = r.requestedBy === ctx.userId;
  assert(!self || (await activeAdmins(ctx)) <= 1, "You raised this request, so another administrator must approve it.");
  if (!approve) assert(note?.trim(), "Say why you are rejecting it, so the requester knows what to fix.");
  if (approve) {
    if (r.kind === "period_close") await closePeriod(ctx, r.periodId);
    if (r.kind === "period_reopen") await reopenPeriod(ctx, r.periodId, r.reason.length >= 10 ? r.reason : `${r.reason} (approved request #${r.id})`);
    if (r.kind === "tax_unlock") await unlockTaxPeriod(ctx, r.periodId, r.jurisdiction as J, r.reason);
  }
  await ctx.db.transaction(async (tx) => {
    await tx.update(approvalRequests).set({ status: approve ? "approved" : "rejected", decidedBy: ctx.userId, decidedAt: new Date(), decisionNote: note?.trim() || null })
      .where(eq(approvalRequests.id, id));
    await audit(tx, ctx, { entity: "approval", entityId: id, action: approve ? "approve" : "reject", newValues: { kind: r.kind, selfApproved: self || undefined }, reason: note ?? null });
    if (!approve) {
      const [p] = await tx.select({ name: periods.name }).from(periods).where(eq(periods.id, r.periodId));
      await notifyDeclined(tx, ctx, { to: r.requestedBy, what: `${KIND_LABEL[r.kind]}: ${p.name}${r.jurisdiction ? ` (${r.jurisdiction})` : ""}`, reason: note, href: "/approvals" });
    }
  });
}

export async function withdrawApproval(ctx: Ctx, id: number) {
  const [r] = await ctx.db.select().from(approvalRequests).where(and(eq(approvalRequests.id, id), eq(approvalRequests.companyId, ctx.companyId)));
  assert(r && r.status === "pending", "Only waiting requests can be withdrawn.");
  assert(r.requestedBy === ctx.userId, "Only the person who asked can withdraw a request.");
  await ctx.db.transaction(async (tx) => {
    await tx.update(approvalRequests).set({ status: "withdrawn", decidedAt: new Date() }).where(eq(approvalRequests.id, id));
    await audit(tx, ctx, { entity: "approval", entityId: id, action: "withdraw" });
  });
}

export async function listApprovals(ctx: Ctx, opts: { status?: "pending" | "decided" } = {}) {
  const rows = await ctx.db.select({
    r: approvalRequests, period: periods.name,
    requester: sql<string>`(select ${users.name} from ${users} where ${users.id} = ${approvalRequests.requestedBy})`,
    decider: sql<string | null>`(select ${users.name} from ${users} where ${users.id} = ${approvalRequests.decidedBy})`,
  })
    .from(approvalRequests).innerJoin(periods, eq(periods.id, approvalRequests.periodId))
    .where(and(eq(approvalRequests.companyId, ctx.companyId),
      opts.status === "pending" ? eq(approvalRequests.status, "pending") : opts.status === "decided" ? sql`${approvalRequests.status} <> 'pending'` : undefined))
    .orderBy(desc(approvalRequests.id)).limit(200);
  return rows;
}

export async function pendingApprovalCount(ctx: Ctx) {
  const [r] = await ctx.db.select({ n: sql<number>`count(*)::int` }).from(approvalRequests)
    .where(and(eq(approvalRequests.companyId, ctx.companyId), eq(approvalRequests.status, "pending")));
  return r.n;
}
