/**
 * Monthly sales-tax settlement and tax deposits (PDF §16.2 deposit, §16.3 settlement, §11.3 challans).
 *
 * Settlement moves the period's output tax, further tax and reverse-charge tax against admissible
 * input tax for one jurisdiction, leaving the net in 2130 (payable) or 1230 (refundable).
 * Every figure is summed from posted journal lines by tax tag + jurisdiction, never typed in.
 */
import { and, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { accounts, bankAccounts, journalLines, journals, periods, withholdingEntries } from "@/db/schema";
import type { Ctx } from "../core/context";
import { assert, translateDbError } from "../core/errors";
import { audit } from "../core/audit";
import { requirePermission } from "../core/permissions";
import { SYS, accountByCode } from "../core/lookup";
import { D, sum } from "../money";
import { postSystemJournal, postedFilter, type JournalLineInput } from "../gl/journals";
import type { Jurisdiction } from "./engine";

const OUTPUT_TAGS = ["st_output", "further_tax", "pst_output", "pst_reverse_charge"] as const;
const INPUT_TAGS = ["st_input", "pst_input"] as const;

/** Net movement per tagged account for one jurisdiction and period (excluding earlier settlements). */
export async function settlementPosition(ctx: Ctx, periodId: number, j: Jurisdiction) {
  const [p] = await ctx.db.select().from(periods).where(and(eq(periods.id, periodId), eq(periods.companyId, ctx.companyId)));
  assert(p, "Period not found.");
  const rows = await ctx.db
    .select({
      accountId: accounts.id, code: accounts.code, name: accounts.name, tag: accounts.taxTag,
      debit: sql<string>`coalesce(sum(${journalLines.debit}), 0)`, credit: sql<string>`coalesce(sum(${journalLines.credit}), 0)`,
    })
    .from(journalLines)
    .innerJoin(journals, eq(journals.id, journalLines.journalId))
    .innerJoin(accounts, eq(accounts.id, journalLines.accountId))
    .where(and(
      eq(journals.companyId, ctx.companyId), postedFilter(), gte(journals.journalDate, p.startDate), lte(journals.journalDate, p.endDate),
      eq(journalLines.jurisdiction, j), inArray(accounts.taxTag, [...OUTPUT_TAGS, ...INPUT_TAGS]),
      sql`coalesce(${journals.sourceDocType}, '') <> 'st_settlement'`,
    ))
    .groupBy(accounts.id, accounts.code, accounts.name, accounts.taxTag)
    .orderBy(accounts.code);
  const outputs = rows.filter((r) => (OUTPUT_TAGS as readonly string[]).includes(r.tag!)).map((r) => ({ ...r, amount: D(r.credit).minus(r.debit) }));
  const inputs = rows.filter((r) => (INPUT_TAGS as readonly string[]).includes(r.tag!)).map((r) => ({ ...r, amount: D(r.debit).minus(r.credit) }));
  const out = sum(outputs.map((o) => o.amount));
  const inp = sum(inputs.map((i) => i.amount));
  return { period: p, outputs, inputs, outputTotal: out.toFixed(2), inputTotal: inp.toFixed(2), net: out.minus(inp).toFixed(2) };
}

export async function postSettlement(ctx: Ctx, periodId: number, j: Jurisdiction) {
  requirePermission(ctx, "tax.file");
  const pos = await settlementPosition(ctx, periodId, j);
  try {
    return await ctx.db.transaction(async (tx) => {
      const done = await tx.select({ id: journals.id }).from(journals).where(and(
        eq(journals.companyId, ctx.companyId), eq(journals.sourceDocType, "st_settlement"), eq(journals.sourceDocId, periodId),
        eq(journals.sourceDocNo, j), eq(journals.status, "posted")));
      assert(!done.length, `The ${j} settlement for ${pos.period.name} has already been posted.`);
      const lines: JournalLineInput[] = [
        ...pos.outputs.filter((o) => !o.amount.isZero()).map((o) => ({ accountId: o.accountId, ...(o.amount.gt(0) ? { debit: o.amount.toFixed(2) } : { credit: o.amount.abs().toFixed(2) }), description: `Settle ${o.name}`, jurisdiction: j })),
        ...pos.inputs.filter((i) => !i.amount.isZero()).map((i) => ({ accountId: i.accountId, ...(i.amount.gt(0) ? { credit: i.amount.toFixed(2) } : { debit: i.amount.abs().toFixed(2) }), description: `Settle ${i.name}`, jurisdiction: j })),
      ];
      const net = D(pos.net);
      assert(lines.length, `There is no ${j} tax activity in ${pos.period.name}.`);
      if (!net.isZero()) {
        const acc = await accountByCode(tx, ctx.companyId, net.gt(0) ? SYS.ST_PAYABLE_NET : SYS.ST_REFUNDABLE);
        lines.push({ accountId: acc.id, ...(net.gt(0) ? { credit: net.toFixed(2) } : { debit: net.abs().toFixed(2) }), description: `${j} net ${net.gt(0) ? "payable" : "refundable"} ${pos.period.name}`, jurisdiction: j });
      }
      const jr = await postSystemJournal(tx, ctx, {
        journalDate: pos.period.endDate, source: "tax", description: `${j} sales tax settlement ${pos.period.name}`,
        sourceDocType: "st_settlement", sourceDocId: periodId, sourceDocNo: j, lines,
      });
      await audit(tx, ctx, { entity: "tax_period", entityId: periodId, action: "settlement", newValues: { jurisdiction: j, net: pos.net, journal: jr.number } });
      return { journalId: jr.id, journalNumber: jr.number, net: pos.net };
    });
  } catch (e) { translateDbError(e); }
}

/** Pay a sales-tax return: Dr 2130, Cr bank, referencing the CPR (challan) number. */
export async function paySalesTax(ctx: Ctx, input: { jurisdiction: Jurisdiction; periodId: number; bankAccountId: number; date: string; amount: string; cprNo: string }) {
  requirePermission(ctx, "tax.file");
  assert(input.cprNo?.trim(), "Enter the CPR (challan) number.");
  try {
    return await ctx.db.transaction(async (tx) => {
      const [bank] = await tx.select().from(bankAccounts).where(and(eq(bankAccounts.id, input.bankAccountId), eq(bankAccounts.companyId, ctx.companyId)));
      assert(bank, "Bank account not found.");
      assert(D(input.amount).gt(0), "Amount must be positive.");
      const jr = await postSystemJournal(tx, ctx, {
        journalDate: input.date, source: "tax", description: `${input.jurisdiction} sales tax paid, CPR ${input.cprNo}`,
        sourceDocType: "tax_challan", sourceDocId: input.periodId, sourceDocNo: input.cprNo,
        lines: [
          { accountCode: SYS.ST_PAYABLE_NET, debit: input.amount, jurisdiction: input.jurisdiction, description: `CPR ${input.cprNo}` },
          { accountId: bank.glAccountId, credit: input.amount, description: `${input.jurisdiction} challan ${input.cprNo}` },
        ],
      });
      await audit(tx, ctx, { entity: "tax_challan", entityId: input.periodId, action: "pay", newValues: input });
      return { journalNumber: jr.number };
    });
  } catch (e) { translateDbError(e); }
}

/** Deposit withheld tax (PDF §16.2): Dr WHT payable, Cr bank; stamp the CPR on each register entry. */
export async function depositWithholding(ctx: Ctx, input: { entryIds: number[]; bankAccountId: number; date: string; cprNo: string }) {
  requirePermission(ctx, "tax.file");
  assert(input.entryIds.length, "Select the deductions being deposited.");
  assert(input.cprNo?.trim(), "Enter the CPR (challan) number.");
  try {
    return await ctx.db.transaction(async (tx) => {
      const entries = await tx.select().from(withholdingEntries).where(and(
        eq(withholdingEntries.companyId, ctx.companyId), inArray(withholdingEntries.id, input.entryIds),
        eq(withholdingEntries.direction, "deducted_by_us"), isNull(withholdingEntries.challanNo)));
      assert(entries.length === input.entryIds.length, "Some deductions were not found or are already deposited.");
      const [bank] = await tx.select().from(bankAccounts).where(and(eq(bankAccounts.id, input.bankAccountId), eq(bankAccounts.companyId, ctx.companyId)));
      assert(bank, "Bank account not found.");
      const byAcc = new Map<number, { amt: ReturnType<typeof D>; taxType: (typeof entries)[number]["taxType"] }>();
      for (const e of entries) byAcc.set(e.accountId, { amt: (byAcc.get(e.accountId)?.amt ?? D(0)).plus(e.amount), taxType: e.taxType });
      const total = sum(entries.map((e) => e.amount));
      const jr = await postSystemJournal(tx, ctx, {
        journalDate: input.date, source: "tax", description: `Withholding tax deposited, CPR ${input.cprNo}`,
        sourceDocType: "wht_challan", sourceDocNo: input.cprNo,
        lines: [
          ...[...byAcc.entries()].map(([accountId, v]) => ({ accountId, debit: v.amt.toFixed(2), description: `CPR ${input.cprNo}`, taxType: v.taxType, jurisdiction: v.taxType === "st_withholding" ? ("FBR" as const) : null })),
          { accountId: bank.glAccountId, credit: total.toFixed(2), description: `WHT challan ${input.cprNo}` },
        ],
      });
      await tx.update(withholdingEntries).set({ challanNo: input.cprNo, depositedOn: input.date }).where(inArray(withholdingEntries.id, input.entryIds));
      await audit(tx, ctx, { entity: "wht_challan", action: "deposit", newValues: { ...input, total: total.toFixed(2), journal: jr.number } });
      return { journalNumber: jr.number, total: total.toFixed(2) };
    });
  } catch (e) { translateDbError(e); }
}
