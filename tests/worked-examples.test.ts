/**
 * The worked posting examples from the asani.io ERP specification (PDF §16), reproduced end to end
 * through the real services and a real Postgres (PGlite, in memory).
 */
import { describe, it, expect, beforeAll } from "vitest";
import { eq } from "drizzle-orm";
import * as s from "@/db/schema";
import { createInvoice, postInvoice } from "@/domain/ar/invoices";
import { createReceipt } from "@/domain/ar/receipts";
import { createBill, postBill, getBill } from "@/domain/ap/bills";
import { createPayment, approvePayment, postPayment, previewPayment } from "@/domain/ap/payments";
import { depositWithholding, postSettlement, settlementPosition } from "@/domain/tax/settlement";
import { trialBalance, taxReconciliation, withholdingStatement } from "@/domain/reports";
import { journalByAccount, setup } from "./helpers";

let t: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => { t = await setup(); });

describe("§16.1 Sale of goods with sales tax and customer withholding", () => {
  let invoiceId: number;
  it("posts Dr AR 118,000 / Cr Sales 100,000 / Cr Output tax 18,000", async () => {
    const c = await t.party("C001");
    const pump = await t.item("PUMP-01");
    invoiceId = (await createInvoice(t.accountant, { customerId: c.id, invoiceDate: "2026-12-05", lines: [{ itemId: pump.id, description: "", quantity: 1, unitPrice: 100000 }] }))!;
    const r = await postInvoice(t.accountant, invoiceId);
    expect(await journalByAccount(t.db, r!.journalId)).toEqual({ "1100": "118000.00", "4000": "-100000.00", "2100": "-18000.00" });
  });

  it("receipt with Rs 4,000 withheld: Dr Bank 114,000 / Dr Advance tax 4,000 / Cr AR 118,000", async () => {
    const c = await t.party("C001");
    const r = await createReceipt(t.accountant, {
      customerId: c.id, receiptDate: "2026-12-20", bankAccountId: t.bank.id, amountReceived: 114000, whtDeducted: 4000,
      certificateNo: "WHT-CERT-001", allocations: [{ invoiceId, amount: 118000 }],
    });
    expect(await journalByAccount(t.db, r!.journalId)).toEqual({ "1030": "114000.00", "1240": "4000.00", "1100": "-118000.00" });
    const [inv] = await t.db.select().from(s.arInvoices).where(eq(s.arInvoices.id, invoiceId));
    expect(inv.amountPaid).toBe("118000.00");
  });
});

describe("§16.2 Purchase of services with Sindh services tax and withholding", () => {
  let billId: number;
  it("bill: Dr Expense 200,000 / Dr Input services tax 30,000 / Cr AP 230,000", async () => {
    const v = await t.party("V001");
    const logistics = await t.item("SRV-LOG");
    billId = (await createBill(t.accountant, { vendorId: v.id, billDate: "2026-12-06", supplierInvoiceNo: "SLS-889", lines: [{ itemId: logistics.id, description: "Freight Dec", quantity: 1, unitPrice: 200000 }] }))!;
    const r = await postBill(t.accountant, billId);
    expect(await journalByAccount(t.db, r!.journalId)).toEqual({ "5040": "200000.00", "1210": "30000.00", "2010": "-230000.00" });
  });

  it("payment: Dr AP 230,000 / Cr Bank 210,000 / Cr WHT payable 20,000 (10% of 200,000, excl. sales tax)", async () => {
    const v = await t.party("V001");
    const input = { vendorId: v.id, paymentDate: "2026-12-15", bankAccountId: t.bank.id, instrumentNo: "CHQ-1001", allocations: [{ billId, amount: 230000 }] };
    const preview = await previewPayment(t.accountant, input);
    expect(preview).toMatchObject({ gross: "230000.00", wht: "20000.00", net: "210000.00" });
    const p = await createPayment(t.accountant, input);
    await expect(approvePayment({ ...t.accountant, role: "approver" }, p!.id)).rejects.toThrow(/maker-checker/);
    await approvePayment(t.approver, p!.id);
    const r = await postPayment(t.approver, p!.id);
    expect(await journalByAccount(t.db, r!.journalId)).toEqual({ "2010": "230000.00", "1030": "-210000.00", "2160": "-20000.00" });
    const stmt = await withholdingStatement(t.accountant, (await t.period("2026-12")).id);
    expect(stmt.byUs[0]).toMatchObject({ section: "153(1)(b)", rate: "10.0000", amount: "20000.00", payeeAtlStatus: "active" });
  });

  it("deposit of withheld tax: Dr WHT payable 20,000 / Cr Bank 20,000, CPR stamped on the register", async () => {
    const stmt = await withholdingStatement(t.accountant, (await t.period("2026-12")).id);
    const r = await depositWithholding(t.taxFiler, { entryIds: stmt.byUs.map((e) => e.id), bankAccountId: t.bank.id, date: "2027-01-10", cprNo: "CPR-2027-000123" });
    expect(r!.total).toBe("20000.00");
    const after = await withholdingStatement(t.accountant, (await t.period("2026-12")).id);
    expect(after.undeposited).toBe("0.00");
    expect(after.byUs[0].challanNo).toBe("CPR-2027-000123");
  });
});

describe("§16.3 Monthly sales tax settlement", () => {
  it("nets FBR output against input into 2130 and the ledger reconciles to the registers", async () => {
    const v = await t.party("V002");
    const pump = await t.item("PUMP-01");
    const billId = (await createBill(t.accountant, { vendorId: v.id, billDate: "2026-12-07", supplierInvoiceNo: "MIS-77", supplierFbrInvoiceNo: "FBR-MIS-77", lines: [{ itemId: pump.id, description: "Pumps for resale", quantity: 1, unitPrice: 50000 }] }))!;
    await postBill(t.accountant, billId); // input tax 9,000
    const dec = await t.period("2026-12");
    const pos = await settlementPosition(t.taxFiler, dec.id, "FBR");
    expect(pos).toMatchObject({ outputTotal: "18000.00", inputTotal: "9000.00", net: "9000.00" });
    const rec = await taxReconciliation(t.taxFiler, dec.id, "FBR");
    expect(rec.checks.map((c) => c.difference)).toEqual(["0.00", "0.00"]);
    const r = await postSettlement(t.taxFiler, dec.id, "FBR");
    expect(await journalByAccount(t.db, r!.journalId)).toEqual({ "2100": "18000.00", "1200": "-9000.00", "2130": "-9000.00" });
    await expect(postSettlement(t.taxFiler, dec.id, "FBR")).rejects.toThrow(/already been posted/);
  });
});

describe("§16.4 Fixed asset with non-creditable tax", () => {
  it("capitalises the blocked sales tax into the asset cost (supplier inactive on ATL)", async () => {
    const v = await t.party("V004"); // registered but inactive
    const laptop = await t.item("LAPTOP");
    const billId = (await createBill(t.accountant, { vendorId: v.id, billDate: "2026-12-08", supplierInvoiceNo: "QT-12", supplierFbrInvoiceNo: "FBR-QT-12", lines: [{ itemId: laptop.id, description: "Laptop", quantity: 2, unitPrice: 150000 }] }))!;
    const r = await postBill(t.accountant, billId);
    expect(await journalByAccount(t.db, r!.journalId)).toEqual({ "1550": "354000.00", "2010": "-354000.00" });
    const bill = await getBill(t.accountant, billId);
    expect(bill!.taxes[0]).toMatchObject({ creditable: false, amount: "54000.00" });
    expect(bill!.bill.validationWarnings).toContain("Supplier is inactive on the ATL: input tax blocked and higher withholding applies.");
  });

  it("pays an inactive AOP supplier at the non-ATL rate plus Eleventh Schedule sales-tax withholding", async () => {
    const v = await t.party("V004");
    const [bill] = await t.db.select().from(s.apBills).where(eq(s.apBills.supplierInvoiceNo, "QT-12"));
    const p = await previewPayment(t.accountant, { vendorId: v.id, paymentDate: "2026-12-20", bankAccountId: t.bank.id, allocations: [{ billId: bill.id, amount: 354000 }] });
    // Income tax: 11% (AOP, non-ATL) of 300,000 = 33,000; sales tax withheld: 5% of 300,000 = 15,000.
    expect(p.lines.map((l) => [l.category, l.rate, l.amount])).toEqual([["WHT_GOODS", "11.0000", "33000.00"], ["ST_WH_11S", "5.0000", "15000.00"]]);
    expect(p.net).toBe("306000.00");
  });
});

describe("§16.5-adjacent: the books stay in balance", () => {
  it("trial balance debits equal credits", async () => {
    const tb = await trialBalance(t.accountant, "2026-07-01", "2027-06-30");
    expect(tb.balanced).toBe(true);
    expect(tb.totals.closingDr).toBe(tb.totals.closingCr);
  });
});
