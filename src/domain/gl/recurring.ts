/**
 * Recurring journals: a saved journal that is entered again every month, quarter or year
 * (rent, depreciation adjustments, standing accruals). Each run creates an ordinary manual
 * journal and sends it for approval, so maker-checker still applies to every copy.
 */
import { and, asc, eq, lte } from "drizzle-orm";
import { recurringJournals, users } from "@/db/schema";
import type { DB } from "@/db/client";
import type { Ctx, Role } from "../core/context";
import { assert } from "../core/errors";
import { audit } from "../core/audit";
import { can, requirePermission } from "../core/permissions";
import { createJournal, prepareLines, submitJournal } from "./journals";

export type Frequency = "monthly" | "quarterly" | "yearly";
export const FREQUENCY: Record<Frequency, string> = { monthly: "Every month", quarterly: "Every quarter", yearly: "Every year" };
const STEP: Record<Frequency, number> = { monthly: 1, quarterly: 3, yearly: 12 };

export interface RecurringInput {
  name: string;
  description: string;
  frequency: Frequency;
  startOn: string;
  endOn?: string | null;
  lines: { accountId: number; debit: string | number; credit: string | number; description?: string | null; locationId?: number | null; departmentId?: number | null; projectId?: number | null }[];
}

/** Next run date. A month-end start stays on month-end; other days are kept, clamped to short months. */
export function advance(date: string, f: Frequency, startDay: number): string {
  const [y, m] = date.split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1 + STEP[f], 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(startDay, last));
  return target.toISOString().slice(0, 10);
}
const dayOf = (d: string) => {
  const [y, m, day] = d.split("-").map(Number);
  return day === new Date(Date.UTC(y, m, 0)).getUTCDate() ? 31 : day;
};

export async function createRecurring(ctx: Ctx, input: RecurringInput) {
  requirePermission(ctx, "journal.create");
  assert(input.name?.trim(), "Give the recurring journal a name.");
  assert(input.description?.trim(), "A journal description is required.");
  assert(input.frequency in STEP, "Choose how often it repeats.");
  assert(/^\d{4}-\d{2}-\d{2}$/.test(input.startOn), "Choose the date of the first journal.");
  assert(!input.endOn || input.endOn >= input.startOn, "The end date must be after the first date.");
  const prepared = await prepareLines(ctx.db, ctx.companyId, "manual", input.lines);
  const dr = new Set(prepared.filter((p) => p.debit.gt(0)).map((p) => p.acc.id));
  const both = prepared.find((p) => p.credit.gt(0) && dr.has(p.acc.id));
  assert(!both, `Account ${both?.acc.code} ${both?.acc.name} is both debited and credited; the journal would have no effect.`);
  return ctx.db.transaction(async (tx) => {
    const [r] = await tx.insert(recurringJournals).values({
      companyId: ctx.companyId, name: input.name.trim(), description: input.description.trim(), frequency: input.frequency,
      nextRunOn: input.startOn, endOn: input.endOn || null, createdBy: ctx.userId,
      lines: prepared.map((p) => ({ accountId: p.acc.id, debit: p.debit.toFixed(2), credit: p.credit.toFixed(2), description: p.l.description ?? null,
        locationId: p.l.locationId ?? null, departmentId: p.l.departmentId ?? null, projectId: p.l.projectId ?? null })),
    }).returning();
    await audit(tx, ctx, { entity: "recurring_journal", entityId: r.id, action: "create", newValues: r });
    return r;
  });
}

export async function setRecurringActive(ctx: Ctx, id: number, active: boolean) {
  requirePermission(ctx, "journal.create");
  const [r] = await ctx.db.update(recurringJournals).set({ isActive: active, lastError: null })
    .where(and(eq(recurringJournals.id, id), eq(recurringJournals.companyId, ctx.companyId))).returning();
  assert(r, "Recurring journal not found.");
  await audit(ctx.db, ctx, { entity: "recurring_journal", entityId: id, action: active ? "resume" : "pause" });
}

/** A template that has never produced a journal can be deleted; after that it can only be paused. */
export async function deleteRecurring(ctx: Ctx, id: number) {
  requirePermission(ctx, "journal.create");
  const [r] = await ctx.db.select().from(recurringJournals).where(and(eq(recurringJournals.id, id), eq(recurringJournals.companyId, ctx.companyId)));
  assert(r, "Recurring journal not found.");
  assert(r.runs === 0, "This recurring journal has already created journals. Pause it instead.");
  await ctx.db.delete(recurringJournals).where(eq(recurringJournals.id, id));
  await audit(ctx.db, ctx, { entity: "recurring_journal", entityId: id, action: "delete", oldValues: r });
}

export async function listRecurring(ctx: Ctx) {
  return ctx.db.select({ r: recurringJournals, by: users.name }).from(recurringJournals).leftJoin(users, eq(users.id, recurringJournals.createdBy))
    .where(eq(recurringJournals.companyId, ctx.companyId)).orderBy(asc(recurringJournals.nextRunOn));
}

/**
 * Create every journal that is due up to `asOf`, each sent for approval.
 * A run that fails (for example, its period is closed) stops that template and records why.
 */
export async function runDueRecurring(ctx: Ctx, asOf: string) {
  requirePermission(ctx, "journal.create");
  const due = await ctx.db.select().from(recurringJournals)
    .where(and(eq(recurringJournals.companyId, ctx.companyId), eq(recurringJournals.isActive, true), lte(recurringJournals.nextRunOn, asOf)));
  const created: string[] = [], errors: string[] = [];
  for (const r of due) {
    let next = r.nextRunOn, runs = r.runs, last = r.lastRunOn, error: string | null = null, active = true;
    const startDay = dayOf(r.nextRunOn);
    while (next <= asOf) {
      if (r.endOn && next > r.endOn) { active = false; break; }
      try {
        const j = await createJournal(ctx, { journalDate: next, description: `${r.description} (${next.slice(0, 7)})`, lines: r.lines, source: "manual" });
        await submitJournal(ctx, j!.id);
        created.push(j!.number);
        last = next; runs++; next = advance(next, r.frequency as Frequency, startDay);
      } catch (e) {
        error = `${next}: ${(e as Error).message}`; errors.push(`${r.name}: ${error}`); break;
      }
    }
    if (r.endOn && next > r.endOn) active = false;
    await ctx.db.update(recurringJournals).set({ nextRunOn: next, runs, lastRunOn: last, lastError: error, isActive: active }).where(eq(recurringJournals.id, r.id));
  }
  return { created, errors };
}

/** At sign-in: create the journals that have come due, as the person signing in (if they may enter journals). */
export async function runDueForUser(db: DB, user: { id: number; companyId: number; role: string }) {
  const ctx: Ctx = { db, companyId: user.companyId, userId: user.id, role: user.role as Role };
  if (!can(ctx, "journal.create")) return;
  await runDueRecurring(ctx, new Date().toISOString().slice(0, 10)).catch(() => undefined);
}
