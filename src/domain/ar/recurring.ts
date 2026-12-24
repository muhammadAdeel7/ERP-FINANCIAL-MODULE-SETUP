/** Invoices that repeat (rent, subscriptions, retainers). Each due date makes a draft, so tax is worked out fresh and someone checks it before posting. */
import { and, asc, eq, lte } from "drizzle-orm";
import { items, parties, recurringInvoices } from "@/db/schema";
import type { Ctx } from "../core/context";
import { DomainError, assert } from "../core/errors";
import { audit } from "../core/audit";
import { requirePermission } from "../core/permissions";
import { getParty } from "../core/lookup";
import { isDate } from "../core/dates";
import { inTx, within } from "../core/tx";
import { D } from "../money";
import { advance, type Frequency } from "../gl/recurring";
import { createInvoice } from "./invoices";

export async function saveRecurringInvoice(ctx: Ctx, i: { name: string; customerId: number; locationId?: number | null; projectId?: number | null; frequency: string; nextDate: string; endDate?: string | null; lines: { itemId?: number | null; description?: string; quantity: string; unitPrice: string }[] }) {
  requirePermission(ctx, "ar.post"); assert(i.name?.trim(), "Give it a name."); assert(["monthly", "quarterly", "yearly"].includes(i.frequency), "Choose how often it repeats."); assert(isDate(i.nextDate), "Enter the first invoice date."); assert(!i.endDate || i.endDate >= i.nextDate, "The end date is before the first invoice.");
  const ls = i.lines.filter((l) => l.itemId || l.description?.trim()); assert(ls.length, "Add at least one line."); assert(ls.every((l) => D(l.quantity || 0).gt(0) && D(l.unitPrice || 0).gt(0)), "Every line needs a quantity and a price.");
  return inTx(ctx, async (tx) => {
    assert((await getParty(tx, ctx.companyId, i.customerId)).isCustomer, "Choose a customer."); const all = await tx.select().from(items).where(eq(items.companyId, ctx.companyId)), lines = ls.map((l) => { const it = all.find((x) => x.id === l.itemId); assert(!l.itemId || it, "Item not found."); return { itemId: it?.id ?? null, description: l.description?.trim() || it!.name, quantity: D(l.quantity).toString(), unitPrice: D(l.unitPrice).toString() }; });
    const [r] = await tx.insert(recurringInvoices).values({ companyId: ctx.companyId, name: i.name.trim(), customerId: i.customerId, locationId: i.locationId ?? null, projectId: i.projectId ?? null, frequency: i.frequency, nextDate: i.nextDate, endDate: i.endDate || null, lines, createdBy: ctx.userId }).returning(); await audit(tx, ctx, { entity: "recurring_invoice", entityId: r.id, action: "create", newValues: { name: r.name, frequency: r.frequency, nextDate: r.nextDate } }); return r.id;
  });
}
export async function setRecurringInvoice(ctx: Ctx, id: number, on: boolean) { requirePermission(ctx, "ar.post"); await inTx(ctx, async (tx) => { const [r] = await tx.update(recurringInvoices).set({ isActive: on }).where(and(eq(recurringInvoices.id, id), eq(recurringInvoices.companyId, ctx.companyId))).returning(); assert(r, "Not found."); await audit(tx, ctx, { entity: "recurring_invoice", entityId: id, action: on ? "resume" : "pause", newValues: { name: r.name } }); }); }
export const listRecurringInvoices = (ctx: Ctx) => ctx.db.select({ r: recurringInvoices, customer: parties.legalName }).from(recurringInvoices).innerJoin(parties, eq(parties.id, recurringInvoices.customerId)).where(eq(recurringInvoices.companyId, ctx.companyId)).orderBy(asc(recurringInvoices.nextDate));

export async function runRecurringInvoices(ctx: Ctx, asOf: string) {
  requirePermission(ctx, "ar.post"); const due = await ctx.db.select().from(recurringInvoices).where(and(eq(recurringInvoices.companyId, ctx.companyId), eq(recurringInvoices.isActive, true), lte(recurringInvoices.nextDate, asOf))); let created = 0; const problems: string[] = [];
  for (const r of due) {
    // Month-end dates stay on month-end.
    const [y, m, d] = r.nextDate.split("-").map(Number), day = d === new Date(Date.UTC(y, m, 0)).getUTCDate() ? 31 : d; let next = r.nextDate;
    try {
      while (next <= asOf && (!r.endDate || next <= r.endDate)) {
        const on = next, after = advance(next, r.frequency as Frequency, day);
        await inTx(ctx, async (tx) => { await createInvoice(within(ctx, tx), { customerId: r.customerId, invoiceDate: on, locationId: r.locationId, projectId: r.projectId, reference: r.name.slice(0, 60), lines: r.lines.map((l) => ({ ...l, ...(l.itemId ? {} : { kind: "service" as const }) })) }); await tx.update(recurringInvoices).set({ nextDate: after }).where(eq(recurringInvoices.id, r.id)); }); next = after; created++;
      }
      if (r.endDate && next > r.endDate) await ctx.db.update(recurringInvoices).set({ isActive: false }).where(eq(recurringInvoices.id, r.id));
    } catch (e) { if (!(e instanceof DomainError)) throw e; problems.push(`${r.name}, ${next}: ${e.message}`); }
  }
  return { created, problems };
}
