/**
 * Fixed Assets and Cash Management, end to end through the real services and Postgres (PGlite).
 */
import { describe, it, expect, beforeAll } from "vitest";
import { and, eq } from "drizzle-orm";
import * as s from "@/db/schema";
import { createBill, postBill } from "@/domain/ap/bills";
import {
  addAsset, addFromPayables, depreciationFor, pendingAdditions, previewDepreciation, retireAsset, runDepreciation, taxWdv, getAsset,
} from "@/domain/fa/assets";
import {
  autoReconcile, bankReconciliation, createEntryFromLine, createStatement, createTransfer, getStatement, parseStatementCsv, reconciliationStatus,
} from "@/domain/cm/cash";
import { trialBalance } from "@/domain/reports";
import { journalByAccount, setup } from "./helpers";

let t: Awaited<ReturnType<typeof setup>>;
const cat = async (code: string) => (await t.db.select().from(s.assetCategories).where(and(eq(s.assetCategories.companyId, t.company.id), eq(s.assetCategories.code, code))))[0];
const bankNamed = async (prefix: string) => (await t.db.select().from(s.bankAccounts)).find((b) => b.name.startsWith(prefix))!;
beforeAll(async () => { t = await setup(); });

describe("Fixed assets", () => {
  let officeId: number;

  it("manual addition: Dr office equipment 120,000 / Cr capital work in progress", async () => {
    const office = await cat("OFFICE");
    const cwip = await t.account("1570");
    officeId = (await addAsset(t.accountant, {
      description: "Photocopier", categoryId: office.id, inServiceDate: "2026-07-15", cost: "120000", offsetAccountId: cwip.id,
    }))!;
    const a = await getAsset(t.accountant, officeId);
    expect(a!.a).toMatchObject({ method: "straight_line", lifeMonths: 60, number: "FA-2027-000001" });
    expect(await journalByAccount(t.db, a!.a.additionJournalId!)).toEqual({ "1540": "120000.00", "1570": "-120000.00" });
  });

  it("first run catches up from the in-service month: Jul–Sep = 3 × 2,000", async () => {
    const sep = await t.period("2026-09");
    const r = await runDepreciation(t.accountant, sep.id);
    expect(r).toMatchObject({ total: "6000.00", assets: 1 });
    expect(await journalByAccount(t.db, r!.journalId!)).toEqual({ "6400": "6000.00", "1630": "-6000.00" });
  });

  it("runs only go forward and never twice for a period", async () => {
    await expect(runDepreciation(t.accountant, (await t.period("2026-08")).id)).rejects.toThrow(/forward in time/);
    await expect(runDepreciation(t.accountant, (await t.period("2026-09")).id)).rejects.toThrow();
  });

  it("adds a capitalised Payables line at cost including blocked input tax (354,000)", async () => {
    const v = await t.party("V004");
    const laptop = await t.item("LAPTOP");
    const billId = (await createBill(t.accountant, { vendorId: v.id, billDate: "2026-12-08", supplierInvoiceNo: "QT-77", lines: [{ itemId: laptop.id, description: "Laptops", quantity: 2, unitPrice: 150000 }] }))!;
    await postBill(t.accountant, billId);
    const pending = await pendingAdditions(t.accountant);
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ cost: "354000.00", accountCode: "1550" });
    const it_ = await cat("IT");
    await addFromPayables(t.accountant, pending[0].lineId, { description: "Laptops x2", categoryId: it_.id, inServiceDate: "2026-12-08" });
    expect(await pendingAdditions(t.accountant)).toHaveLength(0);
  });

  it("December run: photocopier Oct–Dec 6,000 + laptops one month 354,000 / 36 = 9,833.33", async () => {
    const dec = await t.period("2026-12");
    const preview = await previewDepreciation(t.accountant, dec.id);
    expect(preview.total).toBe("15833.33");
    const r = await runDepreciation(t.accountant, dec.id);
    expect(await journalByAccount(t.db, r!.journalId!)).toEqual({ "6400": "15833.33", "1630": "-6000.00", "1640": "-9833.33" });
  });

  it("reducing balance and residual cap", () => {
    expect(depreciationFor({ method: "reducing_balance", cost: "1000000", residualValue: "0", accumulatedDepr: "0", lifeMonths: null, rbRate: "20" }, 1).toFixed(2)).toBe("16666.67");
    expect(depreciationFor({ method: "straight_line", cost: "1200", residualValue: "200", accumulatedDepr: "990", lifeMonths: 10, rbRate: null }, 5).toFixed(2)).toBe("10.00");
  });

  it("retirement with loss: Dr accum 12,000, Dr bank 100,000, Dr loss 8,000 / Cr cost 120,000", async () => {
    await expect(retireAsset(t.accountant, officeId, { date: "2027-02-10", proceeds: "100000", bankAccountId: t.bank.id, reason: "Sold to staff" }))
      .rejects.toThrow(/Run depreciation up to 2027-01-31/);
    const r = await retireAsset(t.accountant, officeId, { date: "2027-01-10", proceeds: "100000", bankAccountId: t.bank.id, reason: "Sold to staff" });
    expect(r!.gainLoss).toBe("-8000.00");
    expect(await journalByAccount(t.db, r!.journalId)).toEqual({ "1630": "12000.00", "1030": "100000.00", "7130": "8000.00", "1540": "-120000.00" });
  });

  it("tax written-down value at 30% from the tax year of first use", () => {
    expect(taxWdv("354000", "30", "2026-12-08", "2027-03-31")).toEqual({ wdvOpening: "354000.00", currentYear: "106200.00", wdvClosing: "247800.00" });
    expect(taxWdv("354000", "30", "2026-12-08", "2027-08-01")).toEqual({ wdvOpening: "247800.00", currentYear: "74340.00", wdvClosing: "173460.00" });
  });
});

describe("Cash management", () => {
  let statementId: number;

  it("bank transfers post between the two GL accounts and reject same-account transfers", async () => {
    const meezan = await bankNamed("Meezan"), petty = await bankNamed("Petty"), cash = await bankNamed("Cash in hand");
    const t1 = await createTransfer(t.accountant, { fromBankId: petty.id, toBankId: meezan.id, date: "2026-12-02", amount: "200000" });
    const [tr] = await t.db.select().from(s.bankTransfers).where(eq(s.bankTransfers.id, t1!));
    expect(await journalByAccount(t.db, tr.journalId!)).toEqual({ "1030": "200000.00", "1020": "-200000.00" });
    await createTransfer(t.accountant, { fromBankId: meezan.id, toBankId: cash.id, date: "2026-12-10", amount: "50000" });
    await expect(createTransfer(t.accountant, { fromBankId: meezan.id, toBankId: meezan.id, date: "2026-12-10", amount: "1" })).rejects.toThrow(/different/);
  });

  it("parses a pasted CSV with withdrawal/deposit columns and DD/MM/YYYY dates", () => {
    const lines = parseStatementCsv("Date,Narration,Ref,Withdrawal,Deposit\n02/12/2026,IBFT from petty cash,T1,,\"200,000.00\"\n10/12/2026,Transfer to cash,T2,50000,\n31/12/2026,Bank charges,,500,");
    expect(lines).toEqual([
      { txnDate: "2026-12-02", description: "IBFT from petty cash", reference: "T1", amount: "200000.00" },
      { txnDate: "2026-12-10", description: "Transfer to cash", reference: "T2", amount: "-50000.00" },
      { txnDate: "2026-12-31", description: "Bank charges", reference: null, amount: "-500.00" },
    ]);
  });

  it("statement must foot: opening + lines = closing", async () => {
    await expect(createStatement(t.accountant, { bankAccountId: t.bank.id, statementNo: "X", statementDate: "2026-12-31", openingBalance: "0", closingBalance: "1",
      lines: [{ txnDate: "2026-12-02", description: "x", amount: "2" }] })).rejects.toThrow(/not the closing balance/);
  });

  it("auto-reconciles the two transfers; the bank charge becomes its own entry", async () => {
    const meezan = await bankNamed("Meezan");
    statementId = (await createStatement(t.accountant, {
      bankAccountId: meezan.id, statementNo: "MZN-2026-12", statementDate: "2026-12-31", openingBalance: "0", closingBalance: "149500",
      lines: [
        { txnDate: "2026-12-03", description: "IBFT from petty cash", reference: "T1", amount: "200000" },
        { txnDate: "2026-12-10", description: "Transfer to cash", reference: "T2", amount: "-50000" },
        { txnDate: "2026-12-31", description: "Bank charges", amount: "-500" },
      ],
    }))!;
    // The transfers match the ledger; the bank charge is recognised by its wording and booked to bank charges (6290).
    const r = await autoReconcile(t.accountant, statementId);
    expect(r.matched).toBe(2);
    expect(r.entries).toBe(1);
    const st = await getStatement(t.accountant, statementId);
    const charge = st!.lines.find((l) => l.l.description === "Bank charges")!;
    expect(charge.l.status).toBe("reconciled");
    expect(await journalByAccount(t.db, charge.l.createdJournalId!)).toEqual({ "6290": "500.00", "1030": "-500.00" });
    const after = await reconciliationStatus(t.accountant, "2026-12-01", "2026-12-31");
    expect(after.problems.filter((p) => p.startsWith("Meezan"))).toEqual([]);
    expect(after.problems).toContain("Petty cash — Karachi: no statement up to 2026-12-31"); // other accounts still need statements
  });

  it("bank reconciliation statement balances at month end and shows deposits in transit afterwards", async () => {
    const meezan = await bankNamed("Meezan");
    const dec = await bankReconciliation(t.accountant, meezan.id, "2026-12-31");
    expect(dec).toMatchObject({ statementBalance: "149500.00", bookBalance: "149500.00", difference: "0.00" });
    const jan = await bankReconciliation(t.accountant, meezan.id, "2027-01-31");
    expect(jan.depositsInTransit.map((d) => d.amount)).toEqual(["100000.00"]); // asset sale proceeds, not yet on a statement
    expect(jan).toMatchObject({ adjustedBank: "249500.00", adjustedBook: "249500.00", difference: "0.00" });
  });

  it("next statement must open at the previous closing balance", async () => {
    const meezan = await bankNamed("Meezan");
    await expect(createStatement(t.accountant, { bankAccountId: meezan.id, statementNo: "MZN-2027-01", statementDate: "2027-01-31", openingBalance: "0", closingBalance: "100000",
      lines: [{ txnDate: "2027-01-10", description: "Asset sale", amount: "100000" }] })).rejects.toThrow(/previous statement's closing balance/);
  });

  it("the ledger still balances", async () => {
    expect((await trialBalance(t.accountant, "2026-07-01", "2027-06-30")).balanced).toBe(true);
  });
});
