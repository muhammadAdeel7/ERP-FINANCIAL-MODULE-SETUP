/**
 * Approvals inbox: everything waiting for a decision, in one list, with whether this person may decide it.
 * It only gathers and routes. The rules (rights, maker-checker, limits, signatures) stay in each document's own service.
 */
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { budgets, consRuns, payrollRuns, payslips, projects, registerRecords, timesheets, users } from "@/db/schema";
import type { Ctx } from "./core/context";
import { assert } from "./core/errors";
import { daysBetween } from "./core/dates";
import { can, type Permission } from "./core/permissions";
import { KIND_LABEL, canDecide, decideApproval, listApprovals } from "./approvals";
import { decidePurchaseOrder } from "./ap/purchase-orders";
import { approvePayment, rejectPayment } from "./ap/payments";
import { decideBudget } from "./budgets";
import { decideRun as decideGroup } from "./consolidation";
import { decideClaim } from "./expenses";
import { approveJournal, rejectJournal } from "./gl/journals";
import { decideStockDoc } from "./inv/docs";
import { decideRun as decidePayroll, monthName } from "./pay/runs";
import { decideTime } from "./projects";
import { REGISTERS, approveRecord, registerOf } from "./registers";
import { waitingList } from "./workflow";

/** `effect` is what approving does, shown before the person confirms. `path` is the function whose access covers it. */
export const INBOX_KINDS = {
  journal: { label: "Journals", perm: "journal.approve", path: "/gl/journals", effect: "It can then be posted to the ledger." },
  payment: { label: "Supplier payments", perm: "payment.approve", path: "/ap/payments", effect: "It can then be posted and paid." },
  purchase_order: { label: "Purchase orders", perm: "po.approve", path: "/ap/orders", effect: "The goods can then be received and billed." },
  expense: { label: "Expense claims", perm: "expense.approve", path: "/ap/expenses", effect: "This posts the claim to the ledger, ready to be paid." },
  stock: { label: "Stock entries", perm: "stock.approve", path: "/inv/entries", effect: "This changes the stock and posts to the ledger." },
  payroll: { label: "Payroll", perm: "payroll.approve", path: "/pay/runs", effect: "This posts the salaries to the ledger, ready to be paid." },
  budget: { label: "Budgets", perm: "budget.approve", path: "/gl/budgets", effect: "This version replaces the one now in force." },
  group: { label: "Group accounts", perm: "group.approve", path: "/group", effect: "The figures are then fixed." },
  time: { label: "Timesheets", perm: "project.approve", path: "/projects/time", effect: "The hours then count towards the project." },
  register: { label: "Registers", perm: "register.approve", path: "/registers", effect: "The entry is then marked as approved." },
  request: { label: "Month and tax requests", perm: "approval.decide", path: "/approvals", effect: "This takes effect immediately." },
} as const satisfies Record<string, { label: string; perm: Permission; path: string; effect: string }>;
export type InboxKind = keyof typeof INBOX_KINDS;

export type InboxItem = {
  kind: InboxKind; id: number; title: string; text: string; amount: string | null; by: string; mine: boolean; days: number; late: boolean; href: string;
  /** Why this person cannot decide it, or null when they can. */
  blocked: string | null;
  /** "2 of 3" when more than one signature is needed. */
  signature: string | null;
  /** Approving completes it; otherwise another signature follows. */
  last: boolean; canReject: boolean;
};

export async function inbox(ctx: Ctx, today: string, mayOpen: (path: string) => boolean): Promise<InboxItem[]> {
  const co = ctx.companyId, on = (k: InboxKind) => mayOpen(INBOX_KINDS[k].path);
  const [docs, pay, buds, groups, time, regs, reqs, people] = await Promise.all([
    waitingList(ctx, today),
    on("payroll") ? ctx.db.select().from(payrollRuns).where(and(eq(payrollRuns.companyId, co), eq(payrollRuns.status, "pending_approval"))) : [],
    on("budget") ? ctx.db.select().from(budgets).where(and(eq(budgets.companyId, co), eq(budgets.status, "submitted"))) : [],
    on("group") ? ctx.db.select().from(consRuns).where(and(eq(consRuns.companyId, co), eq(consRuns.status, "submitted"))) : [],
    on("time") ? ctx.db.select({ t: timesheets, project: projects.name }).from(timesheets).innerJoin(projects, eq(projects.id, timesheets.projectId)).where(and(eq(timesheets.companyId, co), eq(timesheets.status, "submitted"))) : [],
    ctx.db.select().from(registerRecords).where(and(eq(registerRecords.companyId, co), isNull(registerRecords.approvedBy))),
    listApprovals(ctx, { status: "pending" }),
    ctx.db.select({ id: users.id, name: users.name }).from(users).where(eq(users.companyId, co)),
  ]);
  const net = new Map(pay.length ? (await ctx.db.select({ id: payslips.runId, v: sql<string>`sum(${payslips.net})` }).from(payslips).where(inArray(payslips.runId, pay.map((r) => r.id))).groupBy(payslips.runId)).map((x) => [x.id, x.v]) : []);
  const names = new Map(people.map((p) => [p.id, p.name])), age = (d: Date) => Math.max(0, daysBetween(d.toISOString().slice(0, 10), today));
  const item = (kind: InboxKind, x: { id: number; title: string; text: string; amount?: string | null; by: number; since: Date; href: string; own?: boolean }): InboxItem => {
    const mine = x.own ?? x.by === ctx.userId, allowed = can(ctx, INBOX_KINDS[kind].perm);
    return {
      kind, id: x.id, title: x.title, text: x.text, amount: x.amount ?? null, by: names.get(x.by) ?? "", mine, days: age(x.since), late: false, href: x.href, signature: null, last: true,
      blocked: mine ? "You prepared this, so someone else must approve it" : allowed ? null : "Waiting for an approver", canReject: allowed && !mine && kind !== "register",
    };
  };
  const out: InboxItem[] = [
    ...docs.filter((d) => mayOpen(d.href)).map((d): InboxItem => {
      const allowed = can(ctx, INBOX_KINDS[d.document].perm), mine = d.by === ctx.userId;
      return {
        kind: d.document, id: d.id, title: d.number, text: d.text ?? "", amount: Number(d.amount) ? d.amount : null, by: d.preparedBy, mine, days: d.days, late: d.late, href: d.href,
        signature: d.signature.endsWith(" of 1") ? null : d.signature, last: d.last, blocked: allowed || mine ? d.blocked : "Waiting for an approver", canReject: allowed && !mine,
      };
    }),
    ...pay.map((r) => item("payroll", { id: r.id, title: r.number, text: `Salaries for ${monthName(r.month)}`, amount: net.get(r.id), by: r.submittedBy ?? r.createdBy, own: [r.createdBy, r.submittedBy].includes(ctx.userId), since: r.createdAt, href: `/pay/runs/${r.id}` })),
    ...buds.map((b) => item("budget", { id: b.id, title: b.name, text: `Budget, version ${b.version}`, by: b.createdBy, since: b.createdAt, href: `/gl/budgets/${b.id}` })),
    ...groups.map((g) => item("group", { id: g.id, title: g.number, text: `Group accounts to ${g.asOf}`, by: g.createdBy, since: g.createdAt, href: `/group/${g.id}` })),
    ...time.map(({ t, project }) => item("time", { id: t.id, title: `${t.person}, ${Number(t.hours)} hours`, text: `${project}${t.note ? `: ${t.note}` : ""}`, by: t.createdBy, since: t.createdAt, href: "/projects/time" })),
    ...regs.filter((r) => REGISTERS[r.register]?.approve && mayOpen(`/registers/${r.register}`)).map((r) => item("register", { id: r.id, title: r.title, text: REGISTERS[r.register].title, amount: r.amount, by: r.createdBy, since: r.createdAt, href: `/registers/${r.register}?edit=${r.id}#entry` })),
  ];
  // Requests: administrators see all, everyone else sees their own.
  for (const { r, period, requester } of reqs) {
    const mine = r.requestedBy === ctx.userId;
    if (!mine && !can(ctx, "approval.decide")) continue;
    const ok = await canDecide(ctx, r.requestedBy);
    out.push({
      kind: "request", id: r.id, title: `${KIND_LABEL[r.kind]}: ${period}${r.jurisdiction ? ` (${r.jurisdiction})` : ""}`, text: r.reason, amount: null, by: requester, mine, days: age(r.requestedAt), late: false,
      href: r.kind === "tax_unlock" ? `/tax/returns?period=${r.periodId}&j=${r.jurisdiction}` : "/gl/periods", blocked: ok ? null : "Waiting for an administrator", signature: null, last: true, canReject: ok,
    });
  }
  return out.sort((a, b) => Number(b.late) - Number(a.late) || b.days - a.days);
}

/** Approve or reject one item. Each service below applies its own checks, whatever the screen showed. */
export async function decide(ctx: Ctx, kind: InboxKind, id: number, approve: boolean, note: string, mayOpen: (path: string) => boolean): Promise<void> {
  assert(Object.hasOwn(INBOX_KINDS, kind), "Unknown kind of approval.");
  assert(Number.isInteger(id), "Item not found.");
  const path = kind === "register" ? `/registers/${(await registerOf(ctx, id)) ?? ""}` : INBOX_KINDS[kind].path;
  assert(mayOpen(path), "This is not in your responsibilities.", "forbidden");
  const why = note?.trim() ?? "";
  assert(approve || why, "Say why, so the person who prepared it knows what to fix.");
  switch (kind) {
    case "journal": await (approve ? approveJournal(ctx, id) : rejectJournal(ctx, id, why)); return;
    case "payment": await (approve ? approvePayment(ctx, id) : rejectPayment(ctx, id, why)); return;
    case "purchase_order": await decidePurchaseOrder(ctx, id, approve, why || undefined); return;
    case "expense": await decideClaim(ctx, id, approve, why || undefined); return;
    case "stock": await decideStockDoc(ctx, id, approve, why || undefined); return;
    case "payroll": await decidePayroll(ctx, id, approve, why || undefined); return;
    case "budget": await decideBudget(ctx, id, approve, why || undefined); return;
    case "group": await decideGroup(ctx, id, approve, why || undefined); return;
    case "time": await decideTime(ctx, id, approve, why || undefined); return;
    case "register": assert(approve, "Open the entry to change it."); await approveRecord(ctx, id); return;
    case "request": await decideApproval(ctx, id, approve, why || null); return;
  }
}
