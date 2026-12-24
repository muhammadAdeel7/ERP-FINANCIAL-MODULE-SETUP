/** Manual tax, editing drafts, assets typed from a supplier invoice, approvals, and backup/restore. */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { and, eq, sql } from "drizzle-orm";
import * as s from "@/db/schema";
import { createBill, getBill, postBill, previewBill, updateDraftBill } from "@/domain/ap/bills";
import { createInvoice, getInvoice, postInvoice, updateDraftInvoice } from "@/domain/ar/invoices";
import { addAssetWithInvoice, getAsset } from "@/domain/fa/assets";
import { decideApproval, requestApproval, withdrawApproval } from "@/domain/approvals";
import { advanceTaxPeriod, getTaxPeriodStatus } from "@/domain/gl/periods";
import { listBackups, restoreBackup, writeBackup } from "@/domain/backup";
import { journalByAccount, setup } from "./helpers";

let t: Awaited<ReturnType<typeof setup>>;
let dir: string;
beforeAll(async () => {
  t = await setup();
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "erp-backup-"));
  process.env.BACKUP_DIR = dir;
});
afterAll(async () => { await fs.rm(dir, { recursive: true, force: true }); });

describe("tax: automatic by default, manual on request", () => {
  it("a manual amount needs a reason, replaces the calculated one and is used when posting", async () => {
    const v = await t.party("V002");
    const expense = await t.account("6200");
    const base = { vendorId: v.id, billDate: "2026-12-10", supplierInvoiceNo: "MIS-901", supplierFbrInvoiceNo: "FBR-1",
      lines: [{ description: "Spares", kind: "goods" as const, quantity: 1, unitPrice: 10000, accountId: expense.id }] };
    const auto = await previewBill(t.accountant, base);
    expect(auto.taxes[0]).toMatchObject({ amount: "1800.00", overridden: false });
    const key = `1:${auto.taxes[0].code}`;
    await expect(previewBill(t.accountant, { ...base, taxOverrides: { [key]: "1799.50" } })).rejects.toThrow(/reason/);
    const id = (await createBill(t.accountant, { ...base, taxOverrides: { [key]: "1799.50" }, taxOverrideReason: "Supplier rounded down" }))!;
    const draft = await getBill(t.accountant, id);
    expect(draft!.bill).toMatchObject({ taxTotal: "1799.50", total: "11799.50", taxOverrides: { [key]: "1799.50" } });
    const r = await postBill(t.accountant, id);
    expect((await journalByAccount(t.db, r!.journalId))["2010"]).toBe("-11799.50");
    const frozen = await getBill(t.accountant, id);
    expect(frozen!.taxes[0].amount).toBe("1799.50");
    expect((frozen!.taxes[0].reasons as string[]).join(" ")).toMatch(/Changed by hand from 1800.00/);
  });

  it("drafts can be edited before posting, including switching back to automatic tax", async () => {
    const c = await t.party("C001"); const pump = await t.item("PUMP-01");
    const id = (await createInvoice(t.accountant, { customerId: c.id, invoiceDate: "2026-12-11", lines: [{ itemId: pump.id, description: "", quantity: 1, unitPrice: 1000 }] }))!;
    await updateDraftInvoice(t.accountant, id, { customerId: c.id, invoiceDate: "2026-12-11", lines: [{ itemId: pump.id, description: "", quantity: 3, unitPrice: 1000 }] });
    const inv = await getInvoice(t.accountant, id);
    expect(inv!.invoice).toMatchObject({ subtotal: "3000.00", taxOverrides: null });
    await postInvoice(t.accountant, id);
    await expect(updateDraftInvoice(t.accountant, id, { customerId: c.id, invoiceDate: "2026-12-11", lines: [{ itemId: pump.id, description: "", quantity: 1, unitPrice: 1 }] })).rejects.toThrow(/Only draft/);
    const bills = await t.db.select().from(s.apBills).where(eq(s.apBills.status, "posted"));
    await expect(updateDraftBill(t.accountant, bills[0].id, { vendorId: bills[0].vendorId, billDate: "2026-12-10", supplierInvoiceNo: "x", lines: [] })).rejects.toThrow(/Only draft/);
  });
});

describe("fixed assets from a supplier invoice typed on the asset form", () => {
  it("books and posts the bill in Payables and adds the asset at cost (creditable tax claimed)", async () => {
    const v = await t.party("V002");
    const [it_] = await t.db.select().from(s.assetCategories).where(and(eq(s.assetCategories.companyId, t.company.id), eq(s.assetCategories.code, "IT")));
    const id = (await addAssetWithInvoice(t.accountant, {
      description: "Server rack", categoryId: it_.id, inServiceDate: "2026-12-12", vendorId: v.id, invoiceNo: "MIS-555", invoiceDate: "2026-12-12", fbrInvoiceNo: "FBR-555", amount: "200000",
    }))!;
    const a = await getAsset(t.accountant, id);
    expect(a!.a).toMatchObject({ cost: "200000.00", invoiceNo: "MIS-555", vendorId: v.id });
    const bill = await getBill(t.accountant, a!.a.apBillId!);
    expect(bill!.bill).toMatchObject({ status: "posted", supplierInvoiceNo: "MIS-555", total: "236000.00" });
  });

  it("rolls everything back if the asset cannot be added", async () => {
    const v = await t.party("V002");
    const before = (await t.db.select().from(s.apBills)).length;
    await expect(addAssetWithInvoice(t.accountant, { description: "", categoryId: 1, inServiceDate: "2026-12-12", vendorId: v.id, invoiceNo: "MIS-556", invoiceDate: "2026-12-12", amount: "100" })).rejects.toThrow();
    expect((await t.db.select().from(s.apBills)).length).toBe(before);
  });
});

describe("approvals for periods and tax returns", () => {
  it("an accountant asks, only an administrator approves, and the period closes then", async () => {
    const oct = await t.period("2026-10");
    const id = await requestApproval(t.accountant, { kind: "period_close", periodId: oct.id, reason: "Month-end close done" });
    await expect(requestApproval(t.accountant, { kind: "period_close", periodId: oct.id, reason: "again please" })).rejects.toThrow(/already waiting/);
    await expect(decideApproval(t.accountant, id, true)).rejects.toThrow(/not allowed/);
    expect((await t.period("2026-10")).status).toBe("open");
    await expect(decideApproval(t.admin, id, false)).rejects.toThrow(/why/i);
    await decideApproval(t.admin, id, true);
    expect((await t.period("2026-10")).status).toBe("closed");
  });

  it("a reopen request can be withdrawn, and a sole administrator may approve their own request", async () => {
    const oct = await t.period("2026-10");
    const a = await requestApproval(t.accountant, { kind: "period_reopen", periodId: oct.id, reason: "Auditor adjustment needed" });
    await expect(withdrawApproval(t.admin, a)).rejects.toThrow(/Only the person/);
    await withdrawApproval(t.accountant, a);
    const b = await requestApproval(t.admin, { kind: "period_reopen", periodId: oct.id, reason: "Auditor adjustment needed" });
    await decideApproval(t.admin, b, true); // only one active admin in the demo company
    expect((await t.period("2026-10")).status).toBe("open");
    const [req] = await t.db.select().from(s.approvalRequests).where(eq(s.approvalRequests.id, b));
    expect(req.status).toBe("approved");
  });

  it("a locked tax return can be unlocked for amendment with approval", async () => {
    const sep = await t.period("2026-09");
    await advanceTaxPeriod(t.taxFiler, sep.id, "SRB", "in_preparation");
    await advanceTaxPeriod(t.taxFiler, sep.id, "SRB", "filed", "CPR-SEP");
    await advanceTaxPeriod(t.taxFiler, sep.id, "SRB", "locked");
    await expect(requestApproval(t.taxFiler, { kind: "tax_unlock", periodId: sep.id, jurisdiction: "SRB", reason: "short" })).rejects.toThrow(/10 characters/);
    const id = await requestApproval(t.taxFiler, { kind: "tax_unlock", periodId: sep.id, jurisdiction: "SRB", reason: "Missed a supplier invoice, amending return" });
    await decideApproval(t.admin, id, true);
    expect(await getTaxPeriodStatus(t.db, t.company.id, sep.id, "SRB")).toBe("in_preparation");
  });
});

describe("backups", () => {
  it("restores the database to the backup, keeps a safety copy, and re-enables integrity triggers", async () => {
    const name = await writeBackup(t.db, { kind: "manual", createdBy: "test" });
    const count = async (tbl: string) => Number((await t.db.execute(sql.raw(`select count(*)::int as n from "${tbl}"`)) as unknown as { rows: { n: number }[] }).rows[0].n);
    const journalsBefore = await count("journals");
    const v = await t.party("V002");
    const expense = await t.account("6200");
    const id = (await createBill(t.accountant, { vendorId: v.id, billDate: "2026-12-13", supplierInvoiceNo: "AFTER-BACKUP", supplierFbrInvoiceNo: "F", lines: [{ description: "x", kind: "goods", quantity: 1, unitPrice: 100, accountId: expense.id }] }))!;
    await postBill(t.accountant, id);
    expect(await count("journals")).toBe(journalsBefore + 1);

    await expect(restoreBackup(t.admin, name, "yes", "test")).rejects.toThrow(/RESTORE/);
    await expect(restoreBackup(t.accountant, name, "RESTORE", "test")).rejects.toThrow(/not allowed/);
    const r = await restoreBackup(t.admin, name, "RESTORE", "test");
    expect(await count("journals")).toBe(journalsBefore);
    expect((await listBackups()).map((b) => b.name)).toContain(r.safety);

    // New records get fresh ids, and posted journals are protected again.
    const id2 = (await createBill(t.accountant, { vendorId: v.id, billDate: "2026-12-13", supplierInvoiceNo: "AFTER-RESTORE", supplierFbrInvoiceNo: "F", lines: [{ description: "x", kind: "goods", quantity: 1, unitPrice: 100, accountId: expense.id }] }))!;
    const p = await postBill(t.accountant, id2);
    await expect(t.db.delete(s.journalLines).where(eq(s.journalLines.journalId, p!.journalId))).rejects.toThrow();
  });
});
