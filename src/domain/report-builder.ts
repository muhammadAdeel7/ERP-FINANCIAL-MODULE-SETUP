/** Reports people design themselves: choose the rows, the columns, what to add up and which part of the ledger. */
import { and, asc, eq, gte, inArray, lte, sql, type SQL } from "drizzle-orm";
import { accounts, departments, journalLines, journals, locations, parties, projects, savedReports, users, type ReportDef } from "@/db/schema";
import type { Ctx } from "./core/context";
import { assert } from "./core/errors";
import { audit } from "./core/audit";
import { isDate } from "./core/dates";
import { inTx } from "./core/tx";
import { D, sum } from "./money";
import { postedFilter } from "./gl/journals";

// Only these expressions can reach the database, whatever is typed in the address bar.
const DIMS: Record<string, [string, SQL<string>]> = {
  account: ["Account", sql`${accounts.code} || ' ' || ${accounts.name}`], category: ["Account category", sql`${accounts.category}`], class: ["Account class", sql`replace(${accounts.class}::text, '_', ' ')`],
  department: ["Department", sql`coalesce(${departments.name}, 'No department')`], location: ["Location", sql`coalesce(${locations.name}, 'No location')`], project: ["Project", sql`coalesce(${projects.name}, 'No project')`], party: ["Customer or supplier", sql`coalesce(${parties.legalName}, 'None')`],
  month: ["Month", sql`to_char(${journals.journalDate}::date, 'YYYY-MM')`], quarter: ["Quarter", sql`to_char(${journals.journalDate}::date, 'YYYY "Q"Q')`], source: ["Where it came from", sql`${journals.source}::text`],
};
const MEASURES: Record<string, [string, SQL<string>]> = {
  net: ["Debit less credit", sql`sum(${journalLines.debit} - ${journalLines.credit})`], income: ["Credit less debit (income as positive)", sql`sum(${journalLines.credit} - ${journalLines.debit})`], debit: ["Debits", sql`sum(${journalLines.debit})`], credit: ["Credits", sql`sum(${journalLines.credit})`], count: ["Number of lines", sql`count(*)`],
};
const label = (m: Record<string, [string, unknown]>) => Object.entries(m).map(([value, [l]]) => ({ value, label: l }));
export const ROWS = label(DIMS), COLUMNS = [{ value: "none", label: "One total" }, ...label(DIMS).filter((d) => d.value !== "account" && d.value !== "party")], MEASURE = label(MEASURES), CLASSES = ["asset", "liability", "equity", "revenue", "cost_of_sales", "operating_expense", "other", "income_tax"] as const;

export function cleanDef(v: Record<string, unknown>): ReportDef {
  const s = (k: string) => (typeof v[k] === "string" ? v[k].trim() : ""), n = (k: string) => Number(v[k]) || null, rows = s("rows") || "account", columns = s("columns") || "none", measure = s("measure") || "net"; assert(Object.hasOwn(DIMS, rows) && (columns === "none" || Object.hasOwn(DIMS, columns)) && Object.hasOwn(MEASURES, measure), "Choose the rows, columns and figure."); assert(rows !== columns, "The rows and columns must be different.");
  const list = Array.isArray(v.classes) ? v.classes : s("classes") ? s("classes").split(",") : [], code = (k: string) => { assert(!s(k) || /^\d{1,10}$/.test(s(k)), "Account codes are numbers."); return s(k) || undefined; };
  return { rows, columns, measure, classes: CLASSES.filter((c) => list.includes(c)), accountFrom: code("accountFrom"), accountTo: code("accountTo"), departmentId: n("departmentId"), locationId: n("locationId"), projectId: n("projectId") };
}
export async function runReport(ctx: Ctx, def: ReportDef, from: string, to: string) {
  assert(isDate(from) && isDate(to), "Choose the dates."); const r = DIMS[def.rows][1], c = def.columns === "none" ? sql<string>`'Total'` : DIMS[def.columns][1], m = MEASURES[def.measure][1];
  const cells = await ctx.db.select({ r: sql<string>`${r}`.as("r"), c: sql<string>`${c}`.as("c"), v: sql<string>`${m}::text` }).from(journalLines).innerJoin(journals, eq(journals.id, journalLines.journalId)).innerJoin(accounts, eq(accounts.id, journalLines.accountId)).leftJoin(departments, eq(departments.id, journalLines.departmentId)).leftJoin(locations, eq(locations.id, journalLines.locationId)).leftJoin(projects, eq(projects.id, journalLines.projectId)).leftJoin(parties, eq(parties.id, journalLines.partyId))
    .where(and(eq(journals.companyId, ctx.companyId), postedFilter(), sql`${journals.source} <> 'close'`, gte(journals.journalDate, from), lte(journals.journalDate, to), def.classes.length ? inArray(accounts.class, def.classes as (typeof CLASSES)[number][]) : undefined, def.accountFrom ? gte(accounts.code, def.accountFrom) : undefined, def.accountTo ? lte(accounts.code, def.accountTo) : undefined, def.departmentId ? eq(journalLines.departmentId, def.departmentId) : undefined, def.locationId ? eq(journalLines.locationId, def.locationId) : undefined, def.projectId ? eq(journalLines.projectId, def.projectId) : undefined)).groupBy(sql`1`, sql`2`).orderBy(sql`1`, sql`2`).limit(20000);
  const places = def.measure === "count" ? 0 : 2, cols = [...new Set(cells.map((x) => x.c))].sort(), names = [...new Set(cells.map((x) => x.r))], at = new Map(cells.map((x) => [`${x.r}\u0000${x.c}`, x.v]));
  const rows = names.map((name) => { const values = cols.map((k) => D(at.get(`${name}\u0000${k}`) ?? 0)); return { name, values: values.map((x) => x.toFixed(places)), total: sum(values).toFixed(places) }; });
  return { rowLabel: DIMS[def.rows][0], measure: MEASURES[def.measure][0], cols, rows, totals: cols.map((_, i) => sum(rows.map((x) => x.values[i])).toFixed(places)), total: sum(rows.map((x) => x.total)).toFixed(places), places };
}
export async function saveReport(ctx: Ctx, name: string, def: ReportDef) {
  assert(ctx.role !== "viewer", "Your role can run reports but not save them."); assert(name?.trim(), "Name the report.");
  return inTx(ctx, async (tx) => { const [old] = await tx.select().from(savedReports).where(and(eq(savedReports.companyId, ctx.companyId), eq(savedReports.name, name.trim()))); assert(!old || old.createdBy === ctx.userId || ctx.role === "admin", "Someone else has a report with that name."); if (old) { await tx.update(savedReports).set({ definition: def }).where(eq(savedReports.id, old.id)); return old.id; } const [r] = await tx.insert(savedReports).values({ companyId: ctx.companyId, name: name.trim(), definition: def, createdBy: ctx.userId }).returning(); await audit(tx, ctx, { entity: "saved_report", entityId: r.id, action: "create", newValues: { name: r.name } }); return r.id; });
}
export async function deleteReport(ctx: Ctx, id: number) { await inTx(ctx, async (tx) => { const [r] = await tx.select().from(savedReports).where(and(eq(savedReports.id, id), eq(savedReports.companyId, ctx.companyId))); assert(r, "Report not found."); assert(r.createdBy === ctx.userId || ctx.role === "admin", "Only the person who saved a report, or an administrator, can delete it."); await tx.delete(savedReports).where(eq(savedReports.id, id)); await audit(tx, ctx, { entity: "saved_report", entityId: id, action: "delete", oldValues: { name: r.name } }); }); }
export const listReports = (ctx: Ctx) => ctx.db.select({ r: savedReports, by: users.name }).from(savedReports).leftJoin(users, eq(users.id, savedReports.createdBy)).where(eq(savedReports.companyId, ctx.companyId)).orderBy(asc(savedReports.name));
export async function getReport(ctx: Ctx, id: number) { const [r] = await ctx.db.select().from(savedReports).where(and(eq(savedReports.id, id), eq(savedReports.companyId, ctx.companyId))); return r ?? null; }
