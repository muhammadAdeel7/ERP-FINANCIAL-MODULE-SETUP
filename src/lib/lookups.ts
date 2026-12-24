import "server-only";
import { and, asc, eq } from "drizzle-orm";
import * as s from "@/db/schema";
import type { Ctx } from "@/domain/core/context";

/** Reference data for forms (accounts, segments, parties, items, banks, WHT categories). */
export async function formLookups(ctx: Ctx) {
  const [accounts, locations, departments, parties, items, banks, wht, periods, projects] = await Promise.all([
    ctx.db.select().from(s.accounts).where(and(eq(s.accounts.companyId, ctx.companyId), eq(s.accounts.isActive, true))).orderBy(asc(s.accounts.code)),
    ctx.db.select().from(s.locations).where(eq(s.locations.companyId, ctx.companyId)).orderBy(asc(s.locations.code)),
    ctx.db.select().from(s.departments).where(eq(s.departments.companyId, ctx.companyId)).orderBy(asc(s.departments.code)),
    ctx.db.select().from(s.parties).where(and(eq(s.parties.companyId, ctx.companyId), eq(s.parties.isActive, true))).orderBy(asc(s.parties.legalName)),
    ctx.db.select().from(s.items).where(and(eq(s.items.companyId, ctx.companyId), eq(s.items.isActive, true))).orderBy(asc(s.items.code)),
    ctx.db.select().from(s.bankAccounts).where(and(eq(s.bankAccounts.companyId, ctx.companyId), eq(s.bankAccounts.isActive, true))),
    ctx.db.select().from(s.whtCategories).where(and(eq(s.whtCategories.companyId, ctx.companyId), eq(s.whtCategories.isActive, true))).orderBy(asc(s.whtCategories.code)),
    ctx.db.select().from(s.periods).where(eq(s.periods.companyId, ctx.companyId)).orderBy(asc(s.periods.startDate)),
    ctx.db.select().from(s.projects).where(and(eq(s.projects.companyId, ctx.companyId), eq(s.projects.status, "active"))).orderBy(asc(s.projects.code)),
  ]);
  return {
    accounts: accounts.map((a) => ({ id: a.id, code: a.code, name: a.name, isControl: a.isControl, class: a.class })),
    locations: locations.map((l) => ({ id: l.id, code: l.code, name: l.name })),
    departments: departments.map((d) => ({ id: d.id, code: d.code, name: d.name })),
    projects: projects.map((p) => ({ id: p.id, code: p.code, name: p.name })),
    customers: parties.filter((p) => p.isCustomer).map((p) => ({ id: p.id, code: p.code, name: p.legalName, province: p.province })),
    vendors: parties.filter((p) => p.isVendor).map((p) => ({ id: p.id, code: p.code, name: p.legalName, province: p.province, whtCategoryId: p.defaultWhtCategoryId })),
    items: items.map((i) => ({ id: i.id, code: i.code, name: i.name, kind: i.kind, price: i.defaultPrice, taxCategory: i.taxCategory, stocked: i.stocked })),
    banks: banks.map((b) => ({ id: b.id, name: b.name })),
    wht: wht.map((w) => ({ id: w.id, code: w.code, name: w.name, section: w.section })),
    periods: periods.map((p) => ({ id: p.id, code: p.code, name: p.name, start: p.startDate, end: p.endDate, status: p.status })),
  };
}
export type Lookups = Awaited<ReturnType<typeof formLookups>>;

export const today = () => new Date().toISOString().slice(0, 10);
