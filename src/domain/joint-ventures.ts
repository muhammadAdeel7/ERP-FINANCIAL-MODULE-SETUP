/**
 * Joint operations run by this company (IFRS 11). The venture's costs and income are the ledger lines of its project.
 * Billing charges each partner its share: Dr 1140 partner, Cr the same cost accounts, which leaves only our own share
 * in our results. Each billing covers whatever has not been shared yet, so late costs are picked up next time.
 */
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { accounts, bankAccounts, journalLines, journals, jointVentures, jvEntries, jvPartners, parties, projects } from "@/db/schema";
import type { Tx } from "@/db/client";
import type { Ctx } from "./core/context";
import { assert } from "./core/errors";
import { audit } from "./core/audit";
import { nextNumber } from "./core/sequences";
import { requirePermission } from "./core/permissions";
import { isDate } from "./core/dates";
import { inTx } from "./core/tx";
import { D, round2, sum } from "./money";
import { fiscalYearForDate } from "./gl/periods";
import { postSystemJournal, postedFilter } from "./gl/journals";
import { signed } from "./inv/stock";
import { loadProject } from "./projects";

const PARTNER_ACCOUNT = "1140";

async function load(tx: Tx, ctx: Ctx, id: number) { const [v] = await tx.select().from(jointVentures).where(and(eq(jointVentures.id, id), eq(jointVentures.companyId, ctx.companyId))); assert(v, "Joint venture not found.", "not_found"); return v; }
const partnersOf = (tx: Tx, id: number) => tx.select({ p: jvPartners, name: parties.legalName }).from(jvPartners).innerJoin(parties, eq(parties.id, jvPartners.partyId)).where(eq(jvPartners.jvId, id)).orderBy(asc(parties.legalName));

export async function saveVenture(ctx: Ctx, i: { code: string; name: string; projectId: number; agreementRef?: string | null; startDate: string; endDate?: string | null; partners: { partyId: number; share: string }[] }, id?: number | null) {
  requirePermission(ctx, "jv.manage"); assert(i.code?.trim() && i.name?.trim(), "Enter a code and a name."); assert(isDate(i.startDate), "Enter the start date.");
  const ps = i.partners.filter((p) => p.partyId); assert(ps.length, "Add at least one partner."); assert(new Set(ps.map((p) => p.partyId)).size === ps.length, "Each partner can be listed once.");
  assert(ps.every((p) => D(p.share || 0).gt(0)), "Every partner needs a share above zero."); assert(sum(ps.map((p) => p.share)).lt(100), "The partners' shares must total less than 100%: the rest is ours.");
  return inTx(ctx, async (tx) => {
    await loadProject(tx, ctx, i.projectId); const isNew = !id;
    const known = await tx.select({ id: parties.id }).from(parties).where(eq(parties.companyId, ctx.companyId)); assert(ps.every((p) => known.some((k) => k.id === p.partyId)), "Partner not found.");
    const v = { code: i.code.trim().toUpperCase(), name: i.name.trim(), projectId: i.projectId, agreementRef: i.agreementRef?.trim() || null, startDate: i.startDate, endDate: i.endDate || null };
    if (id) {
      const old = await load(tx, ctx, id), used = await tx.select().from(jvEntries).where(eq(jvEntries.jvId, id));
      if (used.length) {
        const now = await partnersOf(tx, id), same = now.length === ps.length && now.every(({ p }) => ps.some((x) => x.partyId === p.partyId && D(x.share).eq(p.share)));
        assert(same && old.projectId === i.projectId, "Partners have already been billed, so the shares and project cannot change. End this venture and register a new one for the new agreement.");
      }
      await tx.update(jointVentures).set(v).where(eq(jointVentures.id, id)); await tx.delete(jvPartners).where(eq(jvPartners.jvId, id));
    } else [{ id }] = await tx.insert(jointVentures).values({ ...v, companyId: ctx.companyId, createdBy: ctx.userId }).returning({ id: jointVentures.id });
    await tx.insert(jvPartners).values(ps.map((p) => ({ jvId: id!, partyId: p.partyId, share: D(p.share).toFixed(4) })));
    await audit(tx, ctx, { entity: "joint_venture", entityId: id, action: isNew ? "create" : "update", newValues: { ...v, partners: ps } }); return id!;
  });
}

/** What the partners still owe for costs and income to a date, by account. */
async function unbilled(tx: Tx, ctx: Ctx, v: typeof jointVentures.$inferSelect, asOf: string) {
  const ps = await partnersOf(tx, v.id), share = sum(ps.map(({ p }) => p.share)).div(100);
  const rows = await tx.select({ id: accounts.id, code: accounts.code, name: accounts.name, all: sql<string>`coalesce(sum(case when ${journals.source} <> 'jv' then ${journalLines.debit} - ${journalLines.credit} end), 0)`, shared: sql<string>`coalesce(sum(case when ${journals.source} = 'jv' then ${journalLines.credit} - ${journalLines.debit} end), 0)` })
    .from(journalLines).innerJoin(journals, eq(journals.id, journalLines.journalId)).innerJoin(accounts, eq(accounts.id, journalLines.accountId))
    .where(and(eq(journals.companyId, ctx.companyId), postedFilter(), eq(journalLines.projectId, v.projectId), sql`${journals.journalDate} between ${v.startDate} and ${asOf}`, sql`${journals.source} <> 'close'`, sql`${accounts.class} in ('revenue', 'cost_of_sales', 'operating_expense', 'other')`)).groupBy(accounts.id).orderBy(asc(accounts.code));
  const lines = rows.map((r) => ({ ...r, due: round2(D(r.all).times(share)).minus(r.shared) })).filter((r) => !D(r.all).isZero() || !D(r.shared).isZero());
  const total = sum(lines.map((l) => l.due)); let left = total;
  const partners = ps.map(({ p, name }, i) => { const amount = i === ps.length - 1 ? left : round2(total.times(p.share).div(share.times(100))); left = left.minus(amount); return { partyId: p.partyId, name, share: p.share, amount }; });
  return { lines, total, partners };
}

/** Bill the partners their share of net cost to a date. A profitable period gives them a credit. */
export async function billPartners(ctx: Ctx, id: number, date: string) {
  requirePermission(ctx, "jv.manage"); assert(isDate(date), "Enter the billing date.");
  return inTx(ctx, async (tx) => {
    const v = await load(tx, ctx, id); assert(v.status === "active", "This venture has ended.");
    const [last] = await tx.select().from(jvEntries).where(and(eq(jvEntries.jvId, id), eq(jvEntries.kind, "billing"))).orderBy(desc(jvEntries.entryDate)).limit(1); assert(!last || date >= last.entryDate, `Partners were last billed on ${last?.entryDate}. Choose that date or later.`);
    const u = await unbilled(tx, ctx, v, date), due = u.lines.filter((l) => !l.due.isZero()); assert(due.length, "There is nothing new to share with the partners.");
    const number = await nextNumber(tx, ctx.companyId, "jv_entry", (await fiscalYearForDate(tx, ctx.companyId, date)).taxYear);
    const [e] = await tx.insert(jvEntries).values({ companyId: ctx.companyId, jvId: id, number, kind: "billing", entryDate: date, amount: u.total.toFixed(2), detail: u.partners.map((p) => ({ partyId: p.partyId, share: p.share, amount: p.amount.toFixed(2) })), createdBy: ctx.userId }).returning();
    const j = await postSystemJournal(tx, ctx, { journalDate: date, source: "jv", description: `${v.name}: partners' share to ${date}`, sourceDocType: "jv_entry", sourceDocId: e.id, sourceDocNo: number, projectId: v.projectId,
      lines: [...u.partners.filter((p) => !p.amount.isZero()).map((p) => signed(PARTNER_ACCOUNT, p.amount, { partyId: p.partyId, description: `${v.code}: ${D(p.share).toString()}% share` })), ...due.map((l) => signed(l.id, l.due.neg(), { description: `${v.code}: charged to partners` }))] });
    await tx.update(jvEntries).set({ journalId: j.id }).where(eq(jvEntries.id, e.id)); await audit(tx, ctx, { entity: "joint_venture", entityId: id, action: "bill", newValues: { number, amount: u.total.toFixed(2) } }); return e.id;
  });
}

export async function settlePartner(ctx: Ctx, id: number, i: { partyId: number; date: string; amount: string; bankAccountId: number }) {
  requirePermission(ctx, "jv.manage"); assert(isDate(i.date), "Enter the date.");
  return inTx(ctx, async (tx) => {
    const v = await load(tx, ctx, id), amount = round2(i.amount || 0); assert(!amount.isZero(), "Enter the amount: positive if received from the partner, negative if paid to them.");
    const s = (await statement(tx, id)).partners.find((p) => p.partyId === i.partyId); assert(s, "That is not a partner in this venture.");
    const owed = D(s.balance); assert(amount.gt(0) ? amount.lte(owed) : amount.gte(owed), `${s.name}'s balance is Rs ${owed.toFixed(2)}. The settlement cannot be more than that.`);
    const [bank] = await tx.select().from(bankAccounts).where(and(eq(bankAccounts.id, i.bankAccountId), eq(bankAccounts.companyId, ctx.companyId))); assert(bank, "Bank account not found.");
    const number = await nextNumber(tx, ctx.companyId, "jv_entry", (await fiscalYearForDate(tx, ctx.companyId, i.date)).taxYear);
    const [e] = await tx.insert(jvEntries).values({ companyId: ctx.companyId, jvId: id, number, kind: "settlement", entryDate: i.date, partyId: i.partyId, amount: amount.toFixed(2), createdBy: ctx.userId }).returning();
    const j = await postSystemJournal(tx, ctx, { journalDate: i.date, source: "jv", description: `${v.name}: settlement with ${s.name}`, sourceDocType: "jv_entry", sourceDocId: e.id, sourceDocNo: number, lines: [signed(bank.glAccountId, amount, { partyId: i.partyId, description: number }), signed(PARTNER_ACCOUNT, amount.neg(), { partyId: i.partyId, description: number })] });
    await tx.update(jvEntries).set({ journalId: j.id }).where(eq(jvEntries.id, e.id)); await audit(tx, ctx, { entity: "joint_venture", entityId: id, action: "settlement", newValues: { number, amount: amount.toFixed(2) } }); return e.id;
  });
}

async function statement(tx: Tx, id: number) {
  const entries = await tx.select().from(jvEntries).where(eq(jvEntries.jvId, id)).orderBy(asc(jvEntries.entryDate), asc(jvEntries.id)), ps = await partnersOf(tx, id);
  const partners = ps.map(({ p, name }) => {
    let run = D(0); const lines = entries.flatMap((e) => { const amt = e.kind === "billing" ? e.detail?.find((d) => d.partyId === p.partyId)?.amount : e.partyId === p.partyId ? D(e.amount).neg().toFixed(2) : undefined; if (amt === undefined) return []; run = run.plus(amt); return [{ date: e.entryDate, number: e.number, kind: e.kind, amount: amt, balance: run.toFixed(2), journalId: e.journalId }]; });
    return { partyId: p.partyId, name, share: p.share, balance: run.toFixed(2), lines };
  });
  return { entries, partners };
}

export async function getVenture(ctx: Ctx, id: number, asOf: string) {
  const v = await load(ctx.db, ctx, id), s = await statement(ctx.db, id), u = await unbilled(ctx.db, ctx, v, asOf), project = await loadProject(ctx.db, ctx, v.projectId);
  const [gl] = await ctx.db.select({ v: sql<string>`coalesce(sum(${journalLines.debit} - ${journalLines.credit}), 0)` }).from(journalLines).innerJoin(journals, eq(journals.id, journalLines.journalId)).innerJoin(accounts, eq(accounts.id, journalLines.accountId)).innerJoin(jvEntries, and(eq(jvEntries.journalId, journals.id), eq(jvEntries.jvId, id))).where(and(postedFilter(), eq(accounts.code, PARTNER_ACCOUNT)));
  const owed = sum(s.partners.map((p) => p.balance));
  return { v, project, ...s, unbilled: { total: u.total.toFixed(2), lines: u.lines.map((l) => ({ ...l, due: l.due.toFixed(2) })), partners: u.partners.map((p) => ({ ...p, amount: p.amount.toFixed(2) })) }, owed: owed.toFixed(2), ledger: D(gl.v).toFixed(2), agrees: owed.eq(gl.v) };
}
export async function listVentures(ctx: Ctx) {
  const rows = await ctx.db.select({ v: jointVentures, project: projects.code }).from(jointVentures).innerJoin(projects, eq(projects.id, jointVentures.projectId)).where(eq(jointVentures.companyId, ctx.companyId)).orderBy(asc(jointVentures.code));
  return Promise.all(rows.map(async (r) => { const s = await statement(ctx.db, r.v.id); return { ...r, partners: s.partners, owed: sum(s.partners.map((p) => p.balance)).toFixed(2), ourShare: D(100).minus(sum(s.partners.map((p) => p.share))).toString() }; }));
}
export async function endVenture(ctx: Ctx, id: number, date: string) {
  requirePermission(ctx, "jv.manage"); assert(isDate(date), "Enter the date.");
  await inTx(ctx, async (tx) => {
    const v = await load(tx, ctx, id), s = await statement(tx, id); assert(v.status === "active", "This venture has already ended.");
    assert(s.partners.every((p) => D(p.balance).isZero()), "Settle every partner's balance before ending the venture."); assert((await unbilled(tx, ctx, v, date)).lines.every((l) => l.due.isZero()), "Some costs have not been shared with the partners yet. Bill them first.");
    await tx.update(jointVentures).set({ status: "ended", endDate: date }).where(eq(jointVentures.id, id)); await audit(tx, ctx, { entity: "joint_venture", entityId: id, action: "close", newValues: { name: v.code, endDate: date } });
  });
}
