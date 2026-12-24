/** Internal and external audits: the plan, requests for information, working papers, findings and what was done about them. */
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { auditEngagements, auditItems } from "@/db/schema";
import type { Tx } from "@/db/client";
import type { Ctx } from "./core/context";
import { assert } from "./core/errors";
import { audit } from "./core/audit";
import { nextNumber } from "./core/sequences";
import { requirePermission } from "./core/permissions";
import { isDate } from "./core/dates";
import { inTx } from "./core/tx";
import { fiscalYearForDate } from "./gl/periods";

export const ITEM_KIND = { step: "Plan step", request: "Information request", workpaper: "Working paper", finding: "Finding" } as const;
async function load(tx: Tx, ctx: Ctx, id: number) { const [e] = await tx.select().from(auditEngagements).where(and(eq(auditEngagements.id, id), eq(auditEngagements.companyId, ctx.companyId))); assert(e, "Audit not found.", "not_found"); return e; }
async function item(tx: Tx, ctx: Ctx, id: number) { const [i] = await tx.select().from(auditItems).where(eq(auditItems.id, id)); assert(i, "Item not found."); const e = await load(tx, ctx, i.engagementId); assert(e.status !== "closed", "This audit is closed."); return { i, e }; }

export async function createAudit(ctx: Ctx, i: { title: string; kind: string; scope: string; leadAuditor: string; fromDate: string; toDate: string; dueDate?: string | null }) {
  requirePermission(ctx, "audit.manage"); assert(i.title?.trim() && i.scope?.trim() && i.leadAuditor?.trim(), "Enter a title, the scope and the lead auditor."); assert(i.kind === "internal" || i.kind === "external", "Choose internal or external."); assert(isDate(i.fromDate) && isDate(i.toDate) && i.toDate >= i.fromDate, "Enter the period being audited.");
  return inTx(ctx, async (tx) => {
    const number = await nextNumber(tx, ctx.companyId, "audit_engagement", (await fiscalYearForDate(tx, ctx.companyId, i.toDate)).taxYear), [e] = await tx.insert(auditEngagements).values({ companyId: ctx.companyId, number, title: i.title.trim(), kind: i.kind, scope: i.scope.trim(), leadAuditor: i.leadAuditor.trim(), fromDate: i.fromDate, toDate: i.toDate, dueDate: i.dueDate || null, createdBy: ctx.userId }).returning();
    await audit(tx, ctx, { entity: "audit_engagement", entityId: e.id, action: "create", newValues: { number, name: e.title } }); return e.id;
  });
}
export async function addItem(ctx: Ctx, engagementId: number, i: { kind: string; title: string; detail?: string | null; risk?: string | null; recommendation?: string | null; assignedTo?: string | null; dueDate?: string | null }) {
  requirePermission(ctx, "audit.manage"); assert(Object.hasOwn(ITEM_KIND, i.kind), "Choose what to add."); assert(i.title?.trim(), "Enter a title."); if (i.kind === "finding") assert(["high", "medium", "low"].includes(i.risk ?? ""), "Rate the finding high, medium or low.");
  return inTx(ctx, async (tx) => {
    const e = await load(tx, ctx, engagementId); assert(e.status !== "closed", "This audit is closed."); const [x] = await tx.insert(auditItems).values({ engagementId, kind: i.kind, title: i.title.trim(), detail: i.detail?.trim() || null, risk: i.kind === "finding" ? i.risk! : null, recommendation: i.recommendation?.trim() || null, assignedTo: i.assignedTo?.trim() || null, dueDate: i.dueDate || null, createdBy: ctx.userId }).returning();
    if (e.status === "planned" && i.kind !== "step") await tx.update(auditEngagements).set({ status: "in_progress" }).where(eq(auditEngagements.id, engagementId)); await audit(tx, ctx, { entity: "audit_engagement", entityId: engagementId, action: "create_entry", newValues: { number: e.number, [i.kind]: x.title } }); return x.id;
  });
}
/** The answer to a request, or management's response and promised action on a finding. */
export async function respond(ctx: Ctx, id: number, v: { response: string; action?: string | null; actionDue?: string | null }) {
  requirePermission(ctx, "audit.respond"); assert(v.response?.trim(), "Write the response.");
  await inTx(ctx, async (tx) => { const { i, e } = await item(tx, ctx, id); assert(i.kind === "request" || i.kind === "finding", "Only requests and findings take a response."); assert(i.status !== "done", "This has already been closed."); assert(!v.action?.trim() || isDate(v.actionDue), "Say when the action will be finished."); await tx.update(auditItems).set({ response: v.response.trim(), action: v.action?.trim() || null, actionDue: v.actionDue || null, status: "responded" }).where(eq(auditItems.id, id)); await audit(tx, ctx, { entity: "audit_engagement", entityId: e.id, action: "respond", newValues: { number: e.number, item: i.title } }); });
}
export async function finishItem(ctx: Ctx, id: number, done: boolean, today: string) {
  requirePermission(ctx, "audit.manage");
  await inTx(ctx, async (tx) => { const { i, e } = await item(tx, ctx, id); if (done && (i.kind === "finding" || i.kind === "request")) assert(i.response, "It needs a response before it can be closed."); await tx.update(auditItems).set(done ? { status: "done", doneBy: ctx.userId, doneOn: today } : { status: i.response ? "responded" : "open", doneBy: null, doneOn: null }).where(eq(auditItems.id, id)); await audit(tx, ctx, { entity: "audit_engagement", entityId: e.id, action: done ? "complete" : "reopen", newValues: { number: e.number, item: i.title } }); });
}
export async function closeAudit(ctx: Ctx, id: number, conclusion: string, today: string) {
  requirePermission(ctx, "audit.manage"); assert(conclusion?.trim(), "Write the conclusion.");
  await inTx(ctx, async (tx) => { const e = await load(tx, ctx, id); assert(e.status !== "closed", "This audit is already closed."); const open = (await tx.select().from(auditItems).where(eq(auditItems.engagementId, id))).filter((i) => i.kind === "finding" ? i.status === "open" : i.status !== "done"); assert(!open.length, `Still open: ${open.slice(0, 4).map((o) => o.title).join("; ")}${open.length > 4 ? ` and ${open.length - 4} more` : ""}. Findings may stay open for follow-up once they have a response.`); await tx.update(auditEngagements).set({ status: "closed", conclusion: conclusion.trim(), closedOn: today }).where(eq(auditEngagements.id, id)); await audit(tx, ctx, { entity: "audit_engagement", entityId: id, action: "close", newValues: { number: e.number } }); });
}
/** A finding whose action is finished after the audit itself has closed. */
export async function followUp(ctx: Ctx, id: number, today: string) {
  requirePermission(ctx, "audit.manage"); await inTx(ctx, async (tx) => { const [i] = await tx.select().from(auditItems).where(eq(auditItems.id, id)); assert(i?.kind === "finding" && i.status === "responded", "Only a finding with a response can be followed up."); const e = await load(tx, ctx, i.engagementId); await tx.update(auditItems).set({ status: "done", doneBy: ctx.userId, doneOn: today }).where(eq(auditItems.id, id)); await audit(tx, ctx, { entity: "audit_engagement", entityId: e.id, action: "complete", newValues: { number: e.number, item: i.title } }); });
}
export async function getAudit(ctx: Ctx, id: number) { const [e] = await ctx.db.select().from(auditEngagements).where(and(eq(auditEngagements.id, id), eq(auditEngagements.companyId, ctx.companyId))); return e ? { e, items: await ctx.db.select().from(auditItems).where(eq(auditItems.engagementId, id)).orderBy(asc(auditItems.id)) } : null; }
export const listAudits = (ctx: Ctx) => ctx.db.select({ e: auditEngagements, findings: sql<number>`(select count(*)::int from audit_items i where i.engagement_id = audit_engagements.id and i.kind = 'finding')`, open: sql<number>`(select count(*)::int from audit_items i where i.engagement_id = audit_engagements.id and i.status <> 'done')` }).from(auditEngagements).where(eq(auditEngagements.companyId, ctx.companyId)).orderBy(desc(auditEngagements.id));
/** Findings from every audit whose promised action is not finished. */
export const openFindings = (ctx: Ctx) => ctx.db.select({ i: auditItems, number: auditEngagements.number }).from(auditItems).innerJoin(auditEngagements, eq(auditEngagements.id, auditItems.engagementId)).where(and(eq(auditEngagements.companyId, ctx.companyId), eq(auditItems.kind, "finding"), sql`${auditItems.status} <> 'done'`)).orderBy(asc(auditItems.actionDue));
