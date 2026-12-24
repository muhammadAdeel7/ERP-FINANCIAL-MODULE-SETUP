/** Cash counts, the cheque register and the bank payment file. */
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { accounts, apPayments, arReceipts, bankAccounts, bankStatementLines, journalLines, journals, parties, registerRecords, users } from "@/db/schema";
import type { Ctx } from "../core/context";
import { assert } from "../core/errors";
import { audit } from "../core/audit";
import { requirePermission } from "../core/permissions";
import { isDate } from "../core/dates";
import { inTx, within } from "../core/tx";
import { D, round2 } from "../money";
import { trialBalance } from "../reports";
import { postSystemJournal } from "../gl/journals";
import { signed } from "../inv/stock";
import { supplierBank } from "../registers";

const DIFFERENCE = "6340", CASH = ["1010", "1020"];
export const cashAccounts = (ctx: Ctx) => ctx.db.select({ b: bankAccounts, code: accounts.code }).from(bankAccounts).innerJoin(accounts, eq(accounts.id, bankAccounts.glAccountId)).where(and(eq(bankAccounts.companyId, ctx.companyId), eq(bankAccounts.isActive, true), inArray(accounts.code, CASH)));
/** Count the cash; a shortage or surplus posts to 6340 with the reason given. */
export async function countCash(ctx: Ctx, i: { bankAccountId: number; date: string; counted: string; countedBy: string; explanation?: string | null }) {
  requirePermission(ctx, "cm.manage"); assert(isDate(i.date), "Enter the date."); assert(i.countedBy?.trim(), "Enter who counted it."); const counted = round2(i.counted || 0); assert(i.counted !== "" && counted.gte(0), "Enter the amount counted.");
  return inTx(ctx, async (tx) => {
    const [x] = await tx.select({ b: bankAccounts, code: accounts.code }).from(bankAccounts).innerJoin(accounts, eq(accounts.id, bankAccounts.glAccountId)).where(and(eq(bankAccounts.id, i.bankAccountId), eq(bankAccounts.companyId, ctx.companyId))); assert(x && CASH.includes(x.code), "Choose a cash or petty cash account.");
    const book = D((await trialBalance(within(ctx, tx), "1900-01-01", i.date)).lines.find((l) => l.id === x.b.glAccountId)?.closing ?? 0), diff = counted.minus(book); assert(diff.isZero() || i.explanation?.trim(), `The ledger says Rs ${book.toFixed(2)}. Explain the difference of Rs ${diff.toFixed(2)}.`);
    const j = diff.isZero() ? null : await postSystemJournal(tx, ctx, { journalDate: i.date, source: "cash", description: `Cash count, ${x.b.name}: ${diff.lt(0) ? "shortage" : "surplus"}. ${i.explanation!.trim()}`, sourceDocType: "cash_count", lines: [signed(x.b.glAccountId, diff), signed(DIFFERENCE, diff.neg())] });
    const [r] = await tx.insert(registerRecords).values({ companyId: ctx.companyId, register: "cash-counts", title: x.b.name, dueDate: i.date, amount: counted.toFixed(2), status: diff.isZero() ? "agreed" : "difference", data: { book: book.toFixed(2), difference: diff.toFixed(2), countedBy: i.countedBy.trim(), explanation: i.explanation?.trim() ?? "", journalId: j ? String(j.id) : "" }, createdBy: ctx.userId }).returning(); await audit(tx, ctx, { entity: "cash_count", entityId: r.id, action: "create", newValues: { name: x.b.name, counted: r.amount, difference: diff.toFixed(2) } }); return r.id;
  });
}
export const listCounts = (ctx: Ctx) => ctx.db.select({ r: registerRecords, by: users.name }).from(registerRecords).leftJoin(users, eq(users.id, registerRecords.createdBy)).where(and(eq(registerRecords.companyId, ctx.companyId), eq(registerRecords.register, "cash-counts"))).orderBy(desc(registerRecords.dueDate), desc(registerRecords.id)).limit(100);

/** Every cheque or instrument given and received, and whether the bank has shown it. */
export async function chequeRegister(ctx: Ctx, from: string, to: string) {
  const cleared = sql<boolean>`exists (select 1 from ${bankStatementLines} sl join ${journalLines} jl on jl.id = sl.journal_line_id where jl.journal_id = ${journals.id})`;
  const out = await ctx.db.select({ id: apPayments.id, number: apPayments.number, date: apPayments.paymentDate, party: parties.legalName, bank: bankAccounts.name, instrument: apPayments.instrumentNo, amount: apPayments.netAmount, status: apPayments.status, cleared }).from(apPayments).innerJoin(parties, eq(parties.id, apPayments.vendorId)).innerJoin(bankAccounts, eq(bankAccounts.id, apPayments.bankAccountId)).leftJoin(journals, eq(journals.id, apPayments.journalId)).where(and(eq(apPayments.companyId, ctx.companyId), sql`${apPayments.paymentDate} between ${from} and ${to}`, sql`${apPayments.journalId} is not null`)).orderBy(asc(apPayments.paymentDate));
  const inn = await ctx.db.select({ id: arReceipts.id, number: arReceipts.number, date: arReceipts.receiptDate, party: parties.legalName, bank: bankAccounts.name, instrument: arReceipts.instrumentNo, amount: arReceipts.amountReceived, status: arReceipts.status, cleared }).from(arReceipts).innerJoin(parties, eq(parties.id, arReceipts.customerId)).innerJoin(bankAccounts, eq(bankAccounts.id, arReceipts.bankAccountId)).leftJoin(journals, eq(journals.id, arReceipts.journalId)).where(and(eq(arReceipts.companyId, ctx.companyId), sql`${arReceipts.receiptDate} between ${from} and ${to}`)).orderBy(asc(arReceipts.receiptDate));
  return [...out.map((r) => ({ ...r, way: "Paid" as const })), ...inn.map((r) => ({ ...r, way: "Received" as const }))].map((r) => ({ ...r, state: r.status === "cancelled" ? "reversed" : r.cleared ? "cleared" : "not yet at the bank" })).sort((a, b) => a.date.localeCompare(b.date));
}

/** Payments ready for the bank's bulk upload. Only accounts a second person approved are used. */
export async function bankFile(ctx: Ctx, bankAccountId: number, from: string, to: string) {
  const rows = await ctx.db.select({ p: apPayments, party: parties.legalName }).from(apPayments).innerJoin(parties, eq(parties.id, apPayments.vendorId)).where(and(eq(apPayments.companyId, ctx.companyId), eq(apPayments.bankAccountId, bankAccountId), eq(apPayments.status, "posted"), sql`${apPayments.paymentDate} between ${from} and ${to}`)).orderBy(asc(apPayments.id));
  const all = await Promise.all(rows.map(async (r) => ({ ...r, bank: await supplierBank(ctx, r.p.vendorId) })));
  return { ready: all.filter((r) => r.bank).map((r) => ({ reference: r.p.number, date: r.p.paymentDate, beneficiary: r.bank!.title, bank: r.bank!.data.bankName, iban: r.bank!.data.iban, amount: r.p.netAmount })), missing: all.filter((r) => !r.bank).map((r) => ({ number: r.p.number, party: r.party, amount: r.p.netAmount })) };
}
