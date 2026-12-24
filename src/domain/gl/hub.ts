/**
 * Accounting hub: other systems (a till, an online shop, a hospital system) send business events; a rule for each kind
 * of event says which accounts it debits and credits. An event is posted once only, however often it is sent.
 */
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { accounts, departments, hubEvents, hubRules, journals, type HubLine } from "@/db/schema";
import type { Ctx } from "../core/context";
import { DomainError, assert } from "../core/errors";
import { audit } from "../core/audit";
import { requirePermission } from "../core/permissions";
import { isDate } from "../core/dates";
import { inTx } from "../core/tx";
import { D, round2, sum } from "../money";
import { postSystemJournal, stockAccountIds, type JournalLineInput } from "./journals";
import { splitRow } from "./import";

const typeCode = (s: string) => (s ?? "").trim().toLowerCase().replace(/\s+/g, "_");
export async function saveHubRule(ctx: Ctx, i: { eventType: string; description: string; lines: HubLine[] }) {
  requirePermission(ctx, "hub.manage"); const eventType = typeCode(i.eventType), lines = i.lines.filter((l) => l.account && l.field?.trim()); assert(/^[a-z][a-z0-9_.-]{1,39}$/.test(eventType), "Name the event with letters, numbers and underscores, such as shop_sale."); assert(i.description?.trim(), "Describe the event."); assert(lines.some((l) => l.side === "debit") && lines.some((l) => l.side === "credit"), "A rule needs at least one debit and one credit.");
  return inTx(ctx, async (tx) => {
    const all = await tx.select().from(accounts).where(and(eq(accounts.companyId, ctx.companyId), eq(accounts.isActive, true))), stock = await stockAccountIds(tx, ctx.companyId), depts = await tx.select().from(departments).where(eq(departments.companyId, ctx.companyId));
    for (const l of lines) { const a = all.find((x) => x.code === l.account); assert(a, `Account ${l.account} not found.`); assert(!a.isControl && !new Set(stock).has(a.id), `${a.code} ${a.name} is kept by its own module, so events cannot post to it.`); assert(!l.department || depts.some((d) => d.code === l.department), `Department ${l.department} not found.`); assert(!l.percent || D(l.percent).gt(0), "Percentages must be above zero."); }
    const v = { description: i.description.trim(), isActive: true, lines: lines.map((l) => ({ side: l.side, account: l.account, field: l.field.trim(), ...(l.percent ? { percent: D(l.percent).toString() } : {}), ...(l.description ? { description: l.description } : {}), ...(l.department ? { department: l.department } : {}) })) };
    const [r] = await tx.insert(hubRules).values({ ...v, companyId: ctx.companyId, eventType, createdBy: ctx.userId }).onConflictDoUpdate({ target: [hubRules.companyId, hubRules.eventType], set: v }).returning(); await audit(tx, ctx, { entity: "hub_rule", entityId: r.id, action: "update", newValues: { name: eventType, ...v } }); return r.id;
  });
}
export async function stopHubRule(ctx: Ctx, id: number) { requirePermission(ctx, "hub.manage"); await inTx(ctx, async (tx) => { const [r] = await tx.update(hubRules).set({ isActive: false }).where(and(eq(hubRules.id, id), eq(hubRules.companyId, ctx.companyId))).returning(); assert(r, "Rule not found."); await audit(tx, ctx, { entity: "hub_rule", entityId: id, action: "pause", newValues: { name: r.eventType } }); }); }
export const listHubRules = (ctx: Ctx) => ctx.db.select().from(hubRules).where(and(eq(hubRules.companyId, ctx.companyId), eq(hubRules.isActive, true))).orderBy(asc(hubRules.eventType));

export type EventInput = { type: string; reference: string; date: string; data: Record<string, string> };
/** Take events in and post them. Repeats of the same type and reference are counted and ignored. */
export async function receiveEvents(ctx: Ctx, source: string, events: EventInput[]) {
  requirePermission(ctx, "hub.manage"); assert(events.length, "There are no events."); assert(events.length <= 1000, "Send at most 1,000 events at a time.");
  events.forEach((e, n) => { assert(typeCode(e.type) && typeCode(e.type).length <= 40, `Event ${n + 1}: the type is missing or too long.`); assert(e.reference?.trim() && e.reference.length <= 60, `Event ${n + 1}: the reference is missing or too long.`); assert(isDate(e.date), `Event ${n + 1}: write the date as YYYY-MM-DD.`); assert(JSON.stringify(e.data).length < 8000, `Event ${n + 1} is too large.`); });
  const added = await ctx.db.insert(hubEvents).values(events.map((e) => ({ companyId: ctx.companyId, eventType: typeCode(e.type), reference: e.reference.trim(), eventDate: e.date, source: source.slice(0, 40), data: e.data, createdBy: ctx.userId }))).onConflictDoNothing().returning({ id: hubEvents.id });
  const r = await processEvents(ctx, added.map((a) => a.id)); return { received: added.length, duplicates: events.length - added.length, ...r };
}
export function parseEvents(text: string): EventInput[] {
  const rows = text.split(/\r?\n/).filter((r) => r.trim()).map(splitRow), head = rows.shift()?.map((h) => h.trim().toLowerCase()) ?? [], at = (k: string) => head.indexOf(k); assert(at("type") >= 0 && at("reference") >= 0 && at("date") >= 0, "The first row must name the columns: type, reference, date, then one column for each amount.");
  return rows.map((c) => ({ type: c[at("type")] ?? "", reference: c[at("reference")] ?? "", date: c[at("date")] ?? "", data: Object.fromEntries(head.map((h, i) => [h, (c[i] ?? "").trim()] as const).filter(([h, v]) => h && v && !["type", "reference", "date"].includes(h))) }));
}

/** Post waiting events, or the ones given. A problem is kept on the event and does not stop the others. */
export async function processEvents(ctx: Ctx, ids?: number[]) {
  requirePermission(ctx, "hub.manage"); if (ids && !ids.length) return { posted: 0, errors: 0 };
  const events = await ctx.db.select().from(hubEvents).where(and(eq(hubEvents.companyId, ctx.companyId), inArray(hubEvents.status, ["new", "error"]), ids ? inArray(hubEvents.id, ids) : undefined)).orderBy(asc(hubEvents.id)).limit(1000), rules = new Map((await listHubRules(ctx)).map((r) => [r.eventType, r])), depts = new Map((await ctx.db.select().from(departments).where(eq(departments.companyId, ctx.companyId))).map((d) => [d.code, d.id])); let posted = 0, errors = 0;
  for (const e of events) {
    try {
      const rule = rules.get(e.eventType); assert(rule, `There is no rule for "${e.eventType}".`);
      const lines = rule.lines.map((l): JournalLineInput => { const raw = l.field === "" ? undefined : e.data[l.field.toLowerCase()] ?? e.data[l.field]; assert(raw !== undefined && raw !== "" && !isNaN(Number(String(raw).replace(/,/g, ""))), `The event has no amount called "${l.field}".`); const v = round2(D(String(raw).replace(/,/g, "")).times(l.percent ?? 100).div(100)), side = v.gte(0) === (l.side === "debit") ? "debit" : "credit"; return { accountCode: l.account, [side]: v.abs().toFixed(2), description: l.description ?? `${e.eventType} ${e.reference}`, departmentId: l.department ? depts.get(l.department) ?? null : null }; });
      const gap = sum(lines.map((l) => D(l.debit ?? 0).minus(l.credit ?? 0))); assert(gap.isZero(), `Debits and credits differ by ${gap.abs().toFixed(2)}.`);
      await inTx(ctx, async (tx) => {
        const [mine] = await tx.select().from(hubEvents).where(eq(hubEvents.id, e.id)).for("update"); assert(mine.status !== "posted", "Already posted.");
        const j = await postSystemJournal(tx, ctx, { journalDate: e.eventDate, source: "hub", description: `${rule.description}: ${e.reference}`, sourceDocType: "hub_event", sourceDocId: e.id, sourceDocNo: e.reference.slice(0, 30), lines }); await tx.update(hubEvents).set({ status: "posted", error: null, journalId: j.id }).where(eq(hubEvents.id, e.id));
      }); posted++;
    } catch (x) { if (!(x instanceof DomainError)) throw x; errors++; await ctx.db.update(hubEvents).set({ status: "error", error: x.message.slice(0, 500) }).where(eq(hubEvents.id, e.id)); }
  }
  if (events.length) await audit(ctx.db, ctx, { entity: "hub_event", entityId: events[0].id, action: "post", newValues: { name: `${events.length} event(s)`, posted, errors } }); return { posted, errors };
}
export async function ignoreEvent(ctx: Ctx, id: number, reason: string) { requirePermission(ctx, "hub.manage"); assert(reason?.trim(), "Give a reason."); await inTx(ctx, async (tx) => { const [e] = await tx.update(hubEvents).set({ status: "ignored", error: reason.trim() }).where(and(eq(hubEvents.id, id), eq(hubEvents.companyId, ctx.companyId), inArray(hubEvents.status, ["new", "error"]))).returning(); assert(e, "Only an event that has not been posted can be ignored."); await audit(tx, ctx, { entity: "hub_event", entityId: id, action: "cancel", newValues: { name: e.reference }, reason }); }); }
export async function listEvents(ctx: Ctx, status?: string) {
  const rows = await ctx.db.select({ e: hubEvents, journal: journals.number }).from(hubEvents).leftJoin(journals, eq(journals.id, hubEvents.journalId)).where(and(eq(hubEvents.companyId, ctx.companyId), status ? eq(hubEvents.status, status) : undefined)).orderBy(desc(hubEvents.id)).limit(200);
  const counts = await ctx.db.select({ status: hubEvents.status, n: sql<number>`count(*)::int` }).from(hubEvents).where(eq(hubEvents.companyId, ctx.companyId)).groupBy(hubEvents.status); return { rows, counts: Object.fromEntries(counts.map((c) => [c.status, c.n])) as Record<string, number> };
}
