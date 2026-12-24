/**
 * Projects: every cost and sale is an ordinary ledger line tagged with the project, so project results are
 * always the ledger's own figures. Hours are shown beside them (their pay is already posted by payroll).
 */
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { accounts, apBills, arInvoices, assetCategories, expenseClaims, journalLines, journals, parties, projectBudgets, projectTasks, projects, timesheets } from "@/db/schema";
import type { Tx } from "@/db/client";
import type { Ctx } from "./core/context";
import { assert } from "./core/errors";
import { audit } from "./core/audit";
import { notifyDeclined } from "./notifications";
import { requirePermission } from "./core/permissions";
import { accountByCode, getParty } from "./core/lookup";
import { isDate } from "./core/dates";
import { inTx, within } from "./core/tx";
import { D, round2, sum, type Decimal } from "./money";
import { trialBalance } from "./reports";
import { postedFilter } from "./gl/journals";
import { createInvoice } from "./ar/invoices";
import { addAsset } from "./fa/assets";

const COST = ["cost_of_sales", "operating_expense"], ALL_PL = ["revenue", ...COST, "other", "income_tax"];

export async function loadProject(tx: Tx, ctx: Ctx, id: number) {
  const [p] = await tx.select().from(projects).where(and(eq(projects.id, id), eq(projects.companyId, ctx.companyId))); assert(p, "Project not found.", "not_found"); return p;
}

export async function saveProject(ctx: Ctx, i: { id?: number | null; code: string; name: string; customerId?: number | null; manager?: string | null; departmentId?: number | null; startDate: string; endDate?: string | null; contractValue?: string; forecastCost?: string | null; status?: string }) {
  requirePermission(ctx, "project.manage");
  assert(i.code?.trim() && i.name?.trim(), "Enter a code and a name."); assert(isDate(i.startDate), "Enter the start date."); assert(!i.endDate || (isDate(i.endDate) && i.endDate >= i.startDate), "The end date must be after the start date.");
  assert(D(i.contractValue || 0).gte(0) && D(i.forecastCost || 0).gte(0), "Amounts cannot be negative.");
  return inTx(ctx, async (tx) => {
    if (i.customerId) assert((await getParty(tx, ctx.companyId, i.customerId)).isCustomer, "Choose a customer.");
    const v = { code: i.code.trim().toUpperCase(), name: i.name.trim(), customerId: i.customerId ?? null, manager: i.manager?.trim() || null, departmentId: i.departmentId ?? null, startDate: i.startDate, endDate: i.endDate || null, contractValue: round2(i.contractValue || 0).toFixed(2), forecastCost: i.forecastCost ? round2(i.forecastCost).toFixed(2) : null };
    if (!i.id) {
      const [p] = await tx.insert(projects).values({ ...v, companyId: ctx.companyId, createdBy: ctx.userId }).returning();
      await audit(tx, ctx, { entity: "project", entityId: p.id, action: "create", newValues: v }); return p.id;
    }
    const old = await loadProject(tx, ctx, i.id); assert(old.status !== "closed", "Reopen the project before changing it.");
    const status = i.status === "on_hold" ? "on_hold" : "active";
    await tx.update(projects).set({ ...v, status }).where(eq(projects.id, i.id));
    await audit(tx, ctx, { entity: "project", entityId: i.id, action: "update", oldValues: old, newValues: { ...v, status } }); return i.id;
  });
}

/** Close when nothing is still to come in; reopen if something does. */
export async function setProjectClosed(ctx: Ctx, id: number, closed: boolean, date: string) {
  requirePermission(ctx, "project.approve"); assert(isDate(date), "Enter a date.");
  await inTx(ctx, async (tx) => {
    const p = await loadProject(tx, ctx, id); assert(closed ? p.status !== "closed" : p.status === "closed", `This project is already ${closed ? "closed" : "open"}.`);
    if (closed) {
      const waiting = [
        [(await tx.select().from(apBills).where(and(eq(apBills.projectId, id), eq(apBills.status, "draft")))).length, "draft supplier bill(s)"], [(await tx.select().from(arInvoices).where(and(eq(arInvoices.projectId, id), eq(arInvoices.status, "draft")))).length, "draft invoice(s)"],
        [(await tx.select().from(expenseClaims).where(and(eq(expenseClaims.projectId, id), inArray(expenseClaims.status, ["draft", "submitted"])))).length, "expense claim(s)"], [(await tx.select().from(timesheets).where(and(eq(timesheets.projectId, id), eq(timesheets.status, "submitted")))).length, "timesheet(s) to approve"],
        [(await tx.select().from(projectTasks).where(and(eq(projectTasks.projectId, id), sql`${projectTasks.billAmount} > 0 and ${projectTasks.invoiceId} is null`))).length, "milestone(s) not billed"],
      ].filter(([n]) => n);
      assert(!waiting.length, `Finish these first: ${waiting.map(([n, w]) => `${n} ${w}`).join(", ")}.`);
      const wip = (await ledger(within(ctx, tx), id, "2999-12-31")).lines.find((l) => l.code === "1570");
      assert(!wip || D(wip.closing).isZero(), "Capital work in progress is still held on this project. Turn it into a fixed asset first.");
    }
    await tx.update(projects).set({ status: closed ? "closed" : "active", closedOn: closed ? date : null }).where(eq(projects.id, id));
    await audit(tx, ctx, { entity: "project", entityId: id, action: closed ? "close" : "reopen", newValues: { name: p.code } });
  });
}

export async function saveProjectBudget(ctx: Ctx, id: number, lines: { accountId: number; amount: string }[]) {
  requirePermission(ctx, "project.manage");
  await inTx(ctx, async (tx) => {
    const p = await loadProject(tx, ctx, id); assert(p.status !== "closed", "This project is closed.");
    const keep = lines.filter((l) => l.accountId && D(l.amount || 0).gt(0)); assert(new Set(keep.map((l) => l.accountId)).size === keep.length, "Each account can be budgeted once.");
    if (keep.length) { const ok = await tx.select().from(accounts).where(and(eq(accounts.companyId, ctx.companyId), inArray(accounts.id, keep.map((l) => l.accountId)))); assert(ok.length === keep.length, "Account not found."); }
    await tx.delete(projectBudgets).where(eq(projectBudgets.projectId, id));
    if (keep.length) await tx.insert(projectBudgets).values(keep.map((l) => ({ projectId: id, accountId: l.accountId, amount: round2(l.amount).toFixed(2) })));
    await audit(tx, ctx, { entity: "project", entityId: id, action: "update", newValues: { name: p.code, budget: sum(keep.map((l) => l.amount)).toFixed(2) } });
  });
}

export async function saveTask(ctx: Ctx, projectId: number, i: { id?: number | null; name: string; dueDate?: string | null; progress?: string; billAmount?: string }) {
  requirePermission(ctx, "project.manage"); assert(i.name?.trim(), "Name the task or milestone.");
  const progress = D(i.progress || 0); assert(progress.gte(0) && progress.lte(100), "Progress is a percentage from 0 to 100."); assert(D(i.billAmount || 0).gte(0), "The amount to bill cannot be negative.");
  return inTx(ctx, async (tx) => {
    const p = await loadProject(tx, ctx, projectId); assert(p.status !== "closed", "This project is closed.");
    const v = { name: i.name.trim(), dueDate: i.dueDate || null, progress: progress.toFixed(4), billAmount: round2(i.billAmount || 0).toFixed(2) };
    let id = i.id ?? null;
    if (id) {
      const [t] = await tx.select().from(projectTasks).where(and(eq(projectTasks.id, id), eq(projectTasks.projectId, projectId))); assert(t, "Task not found."); assert(!t.invoiceId || t.billAmount === v.billAmount, "This milestone has been billed, so its amount cannot change.");
      await tx.update(projectTasks).set(v).where(eq(projectTasks.id, id));
    } else [{ id }] = await tx.insert(projectTasks).values({ ...v, projectId }).returning({ id: projectTasks.id });
    await audit(tx, ctx, { entity: "project", entityId: projectId, action: "update", newValues: { task: v.name, progress: v.progress, billAmount: v.billAmount } }); return id;
  });
}

/** A draft invoice for a milestone, checked and posted in Receivables like any other. */
export async function billMilestone(ctx: Ctx, taskId: number, date: string) {
  requirePermission(ctx, "ar.post"); assert(isDate(date), "Enter the invoice date.");
  return inTx(ctx, async (tx) => {
    const [t] = await tx.select().from(projectTasks).where(eq(projectTasks.id, taskId)).for("update"); assert(t, "Milestone not found.");
    const p = await loadProject(tx, ctx, t.projectId); assert(p.customerId, "Set the project's customer first."); assert(D(t.billAmount).gt(0), "This milestone has nothing to bill.");
    if (t.invoiceId) { const [i] = await tx.select().from(arInvoices).where(eq(arInvoices.id, t.invoiceId)); assert(i?.status === "cancelled", "This milestone has already been billed."); }
    const id = (await createInvoice(within(ctx, tx), { customerId: p.customerId, invoiceDate: date, projectId: p.id, departmentId: p.departmentId, reference: p.code, lines: [{ description: `${p.name}: ${t.name}`, kind: "service", quantity: 1, unitPrice: t.billAmount }] }))!;
    await tx.update(projectTasks).set({ invoiceId: id }).where(eq(projectTasks.id, taskId)); return id;
  });
}

export async function enterTime(ctx: Ctx, i: { projectId: number; taskId?: number | null; workDate: string; person: string; hours: string; costRate?: string; billable: boolean; note?: string | null }) {
  requirePermission(ctx, "timesheet.enter"); assert(isDate(i.workDate), "Enter the date worked."); assert(i.person?.trim(), "Enter who did the work.");
  const hours = D(i.hours || 0); assert(hours.gt(0) && hours.lte(24), "Hours must be between 0 and 24."); assert(D(i.costRate || 0).gte(0), "The rate cannot be negative.");
  return inTx(ctx, async (tx) => {
    const p = await loadProject(tx, ctx, i.projectId); assert(p.status === "active", "Time can only be entered on an active project.");
    if (i.taskId) { const [t] = await tx.select().from(projectTasks).where(and(eq(projectTasks.id, i.taskId), eq(projectTasks.projectId, i.projectId))); assert(t, "That task belongs to another project."); }
    const day = await tx.select().from(timesheets).where(and(eq(timesheets.companyId, ctx.companyId), eq(timesheets.workDate, i.workDate), sql`lower(${timesheets.person}) = lower(${i.person.trim()})`, sql`${timesheets.status} <> 'rejected'`));
    assert(sum(day.map((d) => d.hours)).plus(hours).lte(24), `${i.person.trim()} would have more than 24 hours on ${i.workDate}.`);
    const [t] = await tx.insert(timesheets).values({ companyId: ctx.companyId, projectId: i.projectId, taskId: i.taskId ?? null, workDate: i.workDate, person: i.person.trim(), hours: hours.toFixed(2), costRate: round2(i.costRate || 0).toFixed(2), billable: i.billable, note: i.note?.trim() || null, createdBy: ctx.userId }).returning();
    await audit(tx, ctx, { entity: "timesheet", entityId: t.id, action: "create", newValues: { name: t.person, workDate: t.workDate, hours: t.hours } }); return t.id;
  });
}
export async function decideTime(ctx: Ctx, id: number, approve: boolean, note?: string) {
  requirePermission(ctx, "project.approve");
  await inTx(ctx, async (tx) => {
    const [t] = await tx.select().from(timesheets).where(and(eq(timesheets.id, id), eq(timesheets.companyId, ctx.companyId))); assert(t?.status === "submitted", "This entry is not waiting for approval."); assert(t.createdBy !== ctx.userId, "You entered this time, so someone else must approve it.");
    await tx.update(timesheets).set({ status: approve ? "approved" : "rejected", approvedBy: ctx.userId }).where(eq(timesheets.id, id)); await audit(tx, ctx, { entity: "timesheet", entityId: id, action: approve ? "approve" : "reject", newValues: { name: t.person, hours: t.hours }, reason: note });
    if (!approve) await notifyDeclined(tx, ctx, { to: t.createdBy, what: `Time for ${t.person}, ${Number(t.hours)} hours`, reason: note, href: "/projects/time" });
  });
}
export const listTime = (ctx: Ctx, projectId?: number) => ctx.db.select({ t: timesheets, project: projects.code, task: projectTasks.name }).from(timesheets).innerJoin(projects, eq(projects.id, timesheets.projectId)).leftJoin(projectTasks, eq(projectTasks.id, timesheets.taskId))
  .where(and(eq(timesheets.companyId, ctx.companyId), projectId ? eq(timesheets.projectId, projectId) : undefined)).orderBy(desc(timesheets.workDate), desc(timesheets.id)).limit(200);

const ledger = (ctx: Ctx, projectId: number, asOf: string) => trialBalance(ctx, "1900-01-01", asOf, { projectId, beforeClosing: true });

export async function listProjects(ctx: Ctx, asOf: string) {
  const rows = await ctx.db.select({ p: projects, customer: parties.legalName }).from(projects).leftJoin(parties, eq(parties.id, projects.customerId)).where(eq(projects.companyId, ctx.companyId)).orderBy(asc(projects.code));
  const sums = await ctx.db.select({ id: journalLines.projectId, cls: accounts.class, v: sql<string>`sum(${journalLines.credit} - ${journalLines.debit})` }).from(journalLines).innerJoin(journals, eq(journals.id, journalLines.journalId)).innerJoin(accounts, eq(accounts.id, journalLines.accountId))
    .where(and(eq(journals.companyId, ctx.companyId), postedFilter(), sql`${journals.journalDate} <= ${asOf}`, sql`${journals.source} <> 'close'`, sql`${journalLines.projectId} is not null`)).groupBy(journalLines.projectId, accounts.class);
  return rows.map(({ p, customer }) => {
    const of = (cs: string[], sign = 1) => sum(sums.filter((s) => s.id === p.id && cs.includes(s.cls)).map((s) => s.v)).times(sign), revenue = of(["revenue"]), cost = of(COST, -1);
    return { p, customer, revenue: revenue.toFixed(2), cost: cost.toFixed(2), profit: of(ALL_PL).toFixed(2), margin: revenue.isZero() ? null : of(ALL_PL).div(revenue).times(100).toFixed(1) };
  });
}

/** Everything about one project at a date: budget against actual, work done against billed, cash and forecast. */
export async function projectReport(ctx: Ctx, id: number, asOf: string) {
  const p = await loadProject(ctx.db, ctx, id), tb = (await ledger(ctx, id, asOf)).lines;
  const budget = await ctx.db.select({ b: projectBudgets, a: accounts }).from(projectBudgets).innerJoin(accounts, eq(accounts.id, projectBudgets.accountId)).where(eq(projectBudgets.projectId, id));
  const isIncome = (cls: string) => cls === "revenue", shown = tb.filter((l) => ALL_PL.includes(l.class) || (l.code >= "1500" && l.code < "1600"));
  const keys = new Map([...shown.map((l) => [l.code, { code: l.code, name: l.name, cls: l.class as string, accountId: l.id }] as const), ...budget.map(({ a }) => [a.code, { code: a.code, name: a.name, cls: a.class as string, accountId: a.id }] as const)]);
  const lines = [...keys.values()].sort((a, b) => a.code.localeCompare(b.code)).map((k) => {
    const actual = D(shown.find((l) => l.code === k.code)?.closing ?? 0).times(isIncome(k.cls) ? -1 : 1), bud = D(budget.find(({ a }) => a.code === k.code)?.b.amount ?? 0);
    return { ...k, income: isIncome(k.cls), actual: actual.toFixed(2), budget: bud.toFixed(2), variance: (isIncome(k.cls) ? actual.minus(bud) : bud.minus(actual)).toFixed(2) };
  });
  const total = (f: (l: (typeof lines)[number]) => boolean, k: "actual" | "budget") => sum(lines.filter(f).map((l) => l[k]));
  const revenue = total((l) => l.income, "actual"), cost = total((l) => !l.income && l.cls !== "asset", "actual"), capital = total((l) => l.cls === "asset", "actual"), budgetCost = total((l) => !l.income, "budget");
  const spent = cost.plus(capital), forecastCost = p.forecastCost ? D(p.forecastCost) : budgetCost, complete = forecastCost.gt(0) ? Dmin(spent.div(forecastCost), D(1)) : null;
  const invoices = await ctx.db.select().from(arInvoices).where(and(eq(arInvoices.projectId, id), eq(arInvoices.status, "posted"), sql`${arInvoices.invoiceDate} <= ${asOf}`)), bills = await ctx.db.select().from(apBills).where(and(eq(apBills.projectId, id), eq(apBills.status, "posted"), sql`${apBills.billDate} <= ${asOf}`));
  const signed = (d: { docType: string }) => (d.docType === "credit_note" || d.docType === "debit_note_ap" ? -1 : 1);
  const billed = sum(invoices.map((i) => D(i.subtotal).times(signed(i)))), received = sum(invoices.filter((i) => i.docType !== "credit_note").map((i) => i.amountPaid)), paid = sum(bills.filter((b) => b.docType === "bill").map((b) => b.amountPaid));
  const earned = complete ? D(p.contractValue).times(complete) : null;
  const time = await ctx.db.select().from(timesheets).where(and(eq(timesheets.projectId, id), eq(timesheets.status, "approved"), sql`${timesheets.workDate} <= ${asOf}`));
  const tasks = await ctx.db.select({ t: projectTasks, invoice: arInvoices.number, invoiceStatus: arInvoices.status }).from(projectTasks).leftJoin(arInvoices, eq(arInvoices.id, projectTasks.invoiceId)).where(eq(projectTasks.projectId, id)).orderBy(asc(projectTasks.dueDate), asc(projectTasks.id));
  const f = (d: Decimal | null) => d?.toFixed(2) ?? null;
  return {
    p, lines, tasks, budget, revenue: revenue.toFixed(2), cost: cost.toFixed(2), capital: capital.toFixed(2), profit: revenue.minus(cost).toFixed(2), budgetCost: budgetCost.toFixed(2),
    complete: complete ? complete.times(100).toFixed(1) : null, forecastCost: forecastCost.toFixed(2), costToGo: f(forecastCost.gt(0) ? Dmax(forecastCost.minus(spent), D(0)) : null), forecastProfit: D(p.contractValue).minus(forecastCost).toFixed(2),
    earned: f(earned), billed: billed.toFixed(2), workInProgress: f(earned ? earned.minus(billed) : null), received: received.toFixed(2), paid: paid.toFixed(2), netCash: received.minus(paid).toFixed(2),
    hours: sum(time.map((t) => t.hours)).toFixed(2), billableHours: sum(time.filter((t) => t.billable).map((t) => t.hours)).toFixed(2), timeCost: sum(time.map((t) => D(t.hours).times(t.costRate))).toFixed(2),
  };
}
const Dmin = (a: Decimal, b: Decimal) => (a.lt(b) ? a : b), Dmax = (a: Decimal, b: Decimal) => (a.gt(b) ? a : b);

/** Move the project's capital work in progress into the asset register. */
export async function capitalise(ctx: Ctx, id: number, i: { categoryId: number; date: string; description: string; residualValue?: string; lifeMonths?: number | null }) {
  requirePermission(ctx, "fa.manage"); assert(isDate(i.date), "Enter the date the asset is ready for use.");
  return inTx(ctx, async (tx) => {
    const p = await loadProject(tx, ctx, id), wip = D((await ledger(within(ctx, tx), id, i.date)).lines.find((l) => l.code === "1570")?.closing ?? 0); assert(wip.gt(0), `There is no capital work in progress on this project at ${i.date}.`);
    const [cat] = await tx.select().from(assetCategories).where(and(eq(assetCategories.id, i.categoryId), eq(assetCategories.companyId, ctx.companyId))); assert(cat, "Choose an asset category.");
    return (await addAsset(within(ctx, tx), { description: i.description?.trim() || p.name, categoryId: i.categoryId, inServiceDate: i.date, cost: wip.toFixed(2), residualValue: i.residualValue, lifeMonths: i.lifeMonths, departmentId: p.departmentId, offsetAccountId: (await accountByCode(tx, ctx.companyId, "1570")).id, projectId: id }))!;
  });
}
