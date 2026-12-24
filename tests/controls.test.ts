/** Control layer (PDF §15) and tax-engine rules (PDF §12) exercised against a real database. */
import { describe, it, expect, beforeAll } from "vitest";
import { eq, sql } from "drizzle-orm";
import * as s from "@/db/schema";
import { approveJournal, createJournal, postJournal, reverseJournal, submitJournal } from "@/domain/gl/journals";
import { advanceTaxPeriod, closePeriod, reopenPeriod } from "@/domain/gl/periods";
import { cancelInvoice, createInvoice, getInvoice, postInvoice, previewInvoice } from "@/domain/ar/invoices";
import { submitEInvoice } from "@/domain/ar/einvoice";
import { createBill, postBill } from "@/domain/ap/bills";
import { newTaxCodeVersion } from "@/domain/tax/repo";
import { journalByAccount, setup } from "./helpers";

let t: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => { t = await setup(); });

describe("chart of accounts", () => {
  it("loads all 156 natural accounts with tax tags and control accounts", async () => {
    const accs = await t.db.select().from(s.accounts);
    expect(accs).toHaveLength(156);
    expect(accs.filter((a) => a.isControl).map((a) => a.code).sort()).toEqual(["1100", "2010", "2040"]);
    expect(accs.find((a) => a.code === "2100")!.taxTag).toBe("st_output");
  });
});

describe("journal engine", () => {
  const lines = [{ accountCode: "6200", debit: 5000 }, { accountCode: "1020", credit: 5000 }];

  it("rejects unbalanced journals and manual postings to control accounts", async () => {
    await expect(createJournal(t.accountant, { journalDate: "2026-12-01", description: "x", lines: [{ accountCode: "6200", debit: 10 }, { accountCode: "1020", credit: 9 }] })).rejects.toThrow(/not balanced/);
    await expect(createJournal(t.accountant, { journalDate: "2026-12-01", description: "x", lines: [{ accountCode: "1100", debit: 10 }, { accountCode: "4000", credit: 10 }] })).rejects.toThrow(/control account/);
  });

  it("enforces maker-checker and posts only approved journals", async () => {
    const j = await createJournal(t.accountant, { journalDate: "2026-12-02", description: "Internet bill", lines });
    await expect(postJournal(t.accountant, j!.id)).rejects.toThrow(/approved/);
    await submitJournal(t.accountant, j!.id);
    await expect(approveJournal({ ...t.accountant, role: "approver" }, j!.id)).rejects.toThrow(/maker-checker/);
    await approveJournal(t.approver, j!.id);
    await postJournal(t.accountant, j!.id);
  });

  it("the database itself refuses to edit or delete posted journals and audit records", async () => {
    const [j] = await t.db.select().from(s.journals).where(eq(s.journals.description, "Internet bill"));
    await expect(t.db.execute(sql`update journal_lines set debit = 1 where journal_id = ${j.id}`)).rejects.toThrow();
    await expect(t.db.execute(sql`delete from journals where id = ${j.id}`)).rejects.toThrow();
    await expect(t.db.execute(sql`update journals set description = 'edited' where id = ${j.id}`)).rejects.toThrow();
    await expect(t.db.execute(sql`delete from audit_log`)).rejects.toThrow();
  });

  it("corrects posted journals only by reversal", async () => {
    const [j] = await t.db.select().from(s.journals).where(eq(s.journals.description, "Internet bill"));
    const rev = await reverseJournal(t.accountant, j.id, "2026-12-03", "Posted to wrong month");
    expect(await journalByAccount(t.db, rev!.id)).toEqual({ "6200": "-5000.00", "1020": "5000.00" });
    const [orig] = await t.db.select().from(s.journals).where(eq(s.journals.id, j.id));
    expect(orig).toMatchObject({ status: "reversed", reversedById: rev!.id });
  });
});

describe("period control", () => {
  it("closed periods reject postings; reopening needs admin and a logged reason", async () => {
    const nov = await t.period("2026-11");
    await expect(closePeriod(t.accountant, nov.id)).rejects.toThrow(/not allowed/);
    await closePeriod(t.admin, nov.id);
    await expect(createJournal(t.accountant, { journalDate: "2026-11-15", description: "late", lines: [{ accountCode: "6200", debit: 1 }, { accountCode: "1020", credit: 1 }] })).rejects.toThrow(/closed/);
    await expect(reopenPeriod(t.accountant, nov.id, "auditor adjustment needed")).rejects.toThrow(/not allowed/);
    await expect(reopenPeriod(t.admin, nov.id, "short")).rejects.toThrow(/reason/);
    await reopenPeriod(t.admin, nov.id, "Auditor adjustment for stock count");
    const log = await t.db.select().from(s.auditLog).where(eq(s.auditLog.action, "reopen"));
    expect(log[0].reason).toBe("Auditor adjustment for stock count");
  });

  it("a filed sales-tax period blocks documents with that tax", async () => {
    const oct = await t.period("2026-10");
    await advanceTaxPeriod(t.taxFiler, oct.id, "FBR", "in_preparation");
    await advanceTaxPeriod(t.taxFiler, oct.id, "FBR", "filed", "CPR-OCT-1");
    const c = await t.party("C001"); const pump = await t.item("PUMP-01");
    const id = await createInvoice(t.accountant, { customerId: c.id, invoiceDate: "2026-10-20", lines: [{ itemId: pump.id, description: "", quantity: 1, unitPrice: 1000 }] });
    await expect(postInvoice(t.accountant, id!)).rejects.toThrow(/FBR sales tax period is filed/);
  });
});

describe("tax engine rules", () => {
  it("charges 4% further tax on goods sold to an unregistered buyer", async () => {
    const c = await t.party("C002"); const pump = await t.item("PUMP-01");
    const p = await previewInvoice(t.accountant, { customerId: c.id, invoiceDate: "2026-12-10", lines: [{ itemId: pump.id, description: "", quantity: 1, unitPrice: 100000 }] });
    expect(p.taxes.map((x) => [x.code, x.amount])).toEqual([["ST_STD", "18000.00"], ["ST_FURTHER", "4000.00"]]);
    expect(p.total).toBe("122000.00");
  });

  it("taxes Third Schedule goods on the printed retail price", async () => {
    const c = await t.party("C001"); const batt = await t.item("BATT-01");
    const p = await previewInvoice(t.accountant, { customerId: c.id, invoiceDate: "2026-12-10", lines: [{ itemId: batt.id, description: "", quantity: 4, unitPrice: 20000 }] });
    expect(p.taxes[0]).toMatchObject({ code: "ST_RETAIL", base: "100000.00", amount: "18000.00" }); // 4 × 25,000 retail
    expect(p.subtotal).toBe("80000.00");
  });

  it("charges services tax by place of supply (PRA for Punjab) and zero-rates exports", async () => {
    const c = await t.party("C003"); const it_ = await t.item("SRV-IT"); const pump = await t.item("PUMP-01");
    const p = await previewInvoice(t.accountant, { customerId: c.id, invoiceDate: "2026-12-10", lines: [{ itemId: it_.id, description: "", quantity: 10, unitPrice: 10000 }] });
    expect(p.taxes[0]).toMatchObject({ code: "PRA_STD", jurisdiction: "PRA", amount: "16000.00" });
    const e = await previewInvoice(t.accountant, { customerId: c.id, txnType: "export", invoiceDate: "2026-12-10", lines: [{ itemId: pump.id, description: "", quantity: 1, unitPrice: 100000 }] });
    expect(e.taxes.map((x) => [x.code, x.amount])).toEqual([["ST_ZERO", "0.00"]]);
  });

  it("reverse-charges services from a non-resident: tax owed to SRB, not the vendor", async () => {
    const v = await t.party("V003"); const it_ = await t.item("SRV-IT");
    const id = await createBill(t.accountant, { vendorId: v.id, billDate: "2026-12-11", supplierInvoiceNo: "CS-2026-12", lines: [{ itemId: it_.id, description: "Cloud hosting", quantity: 1, unitPrice: 100000 }] });
    const r = await postBill(t.accountant, id!);
    expect(await journalByAccount(t.db, r!.journalId)).toEqual({ "6260": "100000.00", "1210": "15000.00", "2200": "-15000.00", "2010": "-100000.00" });
  });

  it("reduced-rate provincial services tax is not creditable and goes to 5070", async () => {
    const v = await t.party("V001"); const cln = await t.item("SRV-CLN");
    const id = await createBill(t.accountant, { vendorId: v.id, billDate: "2026-12-11", supplierInvoiceNo: "SLS-CLN-1", lines: [{ itemId: cln.id, description: "Cleaning Dec", quantity: 1, unitPrice: 50000 }] });
    const r = await postBill(t.accountant, id!);
    expect(await journalByAccount(t.db, r!.journalId)).toEqual({ "6130": "50000.00", "5070": "4000.00", "2010": "-54000.00" });
  });

  it("a rate change creates a new version and never rewrites history", async () => {
    const c = await t.party("C001"); const pump = await t.item("PUMP-01");
    const before = await createInvoice(t.accountant, { customerId: c.id, invoiceDate: "2026-12-28", lines: [{ itemId: pump.id, description: "", quantity: 1, unitPrice: 10000 }] });
    await postInvoice(t.accountant, before!);
    await newTaxCodeVersion(t.taxFiler, "ST_STD", { rate: "19", effectiveFrom: "2027-01-01", legalRef: "Hypothetical SRO for test" });
    const after = await createInvoice(t.accountant, { customerId: c.id, invoiceDate: "2027-01-05", lines: [{ itemId: pump.id, description: "", quantity: 1, unitPrice: 10000 }] });
    await postInvoice(t.accountant, after!);
    const a = await getInvoice(t.accountant, before!); const b = await getInvoice(t.accountant, after!);
    expect([a!.taxes[0].ruleVersion, a!.taxes[0].amount]).toEqual([1, "1800.00"]);
    expect([b!.taxes[0].ruleVersion, b!.taxes[0].amount]).toEqual([2, "1900.00"]);

    // A credit note in January against the December invoice uses the original (v1, 18%) rule.
    const cn = await createInvoice(t.accountant, { docType: "credit_note", originalInvoiceId: before!, customerId: c.id, invoiceDate: "2027-01-06", lines: [{ itemId: pump.id, description: "Return", quantity: 1, unitPrice: 10000 }] });
    const r = await postInvoice(t.accountant, cn!);
    expect(await journalByAccount(t.db, r!.journalId)).toEqual({ "1100": "-11800.00", "4040": "10000.00", "2100": "1800.00" });
    const cn2 = await createInvoice(t.accountant, { docType: "credit_note", originalInvoiceId: before!, customerId: c.id, invoiceDate: "2027-01-06", lines: [{ itemId: pump.id, description: "Again", quantity: 1, unitPrice: 1 }] });
    await expect(postInvoice(t.accountant, cn2!)).rejects.toThrow(/exceed/);
  });
});

describe("e-invoice lifecycle", () => {
  it("accepts once (idempotent) and then blocks cancellation — corrections go through credit notes", async () => {
    const c = await t.party("C001"); const pump = await t.item("PUMP-01");
    const id = (await createInvoice(t.accountant, { customerId: c.id, invoiceDate: "2026-12-12", lines: [{ itemId: pump.id, description: "", quantity: 1, unitPrice: 5000 }] }))!;
    await postInvoice(t.accountant, id);
    const r1 = await submitEInvoice(t.accountant, id);
    const r2 = await submitEInvoice(t.accountant, id);
    expect(r1.status).toBe("accepted");
    expect(r2.fbrInvoiceNo).toBe(r1.fbrInvoiceNo);
    expect(await t.db.select().from(s.einvoiceSubmissions).where(eq(s.einvoiceSubmissions.invoiceId, id))).toHaveLength(1);
    await expect(cancelInvoice(t.accountant, id, "customer changed mind")).rejects.toThrow(/credit note/);
    await expect(t.db.execute(sql`update ar_invoices set total = 1 where id = ${id}`)).rejects.toThrow();
  });
});
