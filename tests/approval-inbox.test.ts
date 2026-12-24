/** Approvals inbox: one list to approve or reject from, with every document's own rules still applied. */
import { describe, it, expect, beforeAll } from "vitest";
import { and, desc, eq } from "drizzle-orm";
import * as s from "@/db/schema";
import type { Ctx } from "@/domain/core/context";
import { decide, inbox } from "@/domain/approval-inbox";
import { requestApproval } from "@/domain/approvals";
import { createBill, postBill } from "@/domain/ap/bills";
import { createPayment, pendingPaymentsByBill } from "@/domain/ap/payments";
import { createJournal, submitJournal } from "@/domain/gl/journals";
import { markRead, myNotifications } from "@/domain/notifications";
import { delegate, saveRule } from "@/domain/workflow";
import { DEFAULT_RESPONSIBILITIES, canOpen } from "@/lib/responsibilities";
import { setup } from "./helpers";

let t: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => { t = await setup(); });
const today = new Date().toISOString().slice(0, 10);
const open = (c: Ctx) => (p: string) => canOpen(p, DEFAULT_RESPONSIBILITIES[c.role], c.role);
const list = (c: Ctx) => inbox(c, today, open(c));
const act = (c: Ctx, kind: Parameters<typeof decide>[1], id: number, ok: boolean, note = "") => decide(c, kind, id, ok, note, open(c));
const journal = async (amount = 5000, by = t.accountant) => {
  const j = (await createJournal(by, { journalDate: "2026-12-02", description: "Inbox test", lines: [{ accountCode: "6200", debit: amount }, { accountCode: "1020", credit: amount }] }))!;
  await submitJournal(by, j.id); return j.id;
};
const statusOf = async (id: number) => (await t.db.select().from(s.journals).where(eq(s.journals.id, id)))[0].status;
const find = async (c: Ctx, kind: string, id: number) => (await list(c)).find((i) => i.kind === kind && i.id === id);

describe("approvals inbox", () => {
  it("offers an item to the approver, not to the person who prepared it", async () => {
    const id = await journal();
    expect(await find(t.approver, "journal", id)).toMatchObject({ blocked: null, canReject: true, amount: "5000.00", text: "Inbox test" });
    expect(await find(t.accountant, "journal", id)).toMatchObject({ mine: true, canReject: false, blocked: expect.stringMatching(/someone else/) });
    await expect(act(t.accountant, "journal", id, true)).rejects.toThrow(/not allowed/);
    await act(t.approver, "journal", id, true);
    expect(await statusOf(id)).toBe("approved");
    expect(await find(t.approver, "journal", id)).toBeUndefined();
    await expect(act(t.approver, "journal", id, true)).rejects.toThrow(/pending approval/);
  });

  it("never lets an administrator approve their own work", async () => {
    const id = await journal(100, t.admin);
    expect((await find(t.admin, "journal", id))!.blocked).toMatch(/You prepared this/);
    await expect(act(t.admin, "journal", id, true)).rejects.toThrow(/maker-checker/);
  });

  it("needs a reason to reject, and keeps it in the history", async () => {
    const id = await journal();
    await expect(act(t.approver, "journal", id, false, "  ")).rejects.toThrow(/Say why/);
    await act(t.approver, "journal", id, false, "Wrong account");
    expect(await statusOf(id)).toBe("draft");
    const [log] = await t.db.select().from(s.auditLog).where(and(eq(s.auditLog.entity, "journal"), eq(s.auditLog.entityId, id))).orderBy(desc(s.auditLog.id)).limit(1);
    expect(log).toMatchObject({ action: "reject", reason: "Wrong account", userId: t.approver.userId });
  });

  it("rejecting a supplier payment cancels it and frees its bill", async () => {
    const v = (await t.party("V001")).id;
    const bill = (await createBill(t.accountant, { vendorId: v, billDate: "2026-12-02", supplierInvoiceNo: "INBOX-1", lines: [{ itemId: (await t.item("SRV-LOG")).id, description: "Freight", quantity: 1, unitPrice: 1000 }] }))!;
    await postBill(t.accountant, bill);
    const [b] = await t.db.select().from(s.apBills).where(eq(s.apBills.id, bill));
    const pay = async () => (await createPayment(t.accountant, { vendorId: v, paymentDate: "2026-12-10", bankAccountId: t.bank.id, allocations: [{ billId: bill, amount: b.total }] }))!.id;
    const first = await pay();
    expect((await pendingPaymentsByBill(t.accountant)).has(bill)).toBe(true);
    await expect(act(t.accountant, "payment", first, false, "No")).rejects.toThrow(/not allowed/);
    await act(t.approver, "payment", first, false, "Pay next month");
    expect((await t.db.select().from(s.apPayments).where(eq(s.apPayments.id, first)))[0].status).toBe("cancelled");
    expect((await pendingPaymentsByBill(t.accountant)).has(bill)).toBe(false);
    const second = await pay(); await act(t.approver, "payment", second, true);
    expect((await t.db.select().from(s.apPayments).where(eq(s.apPayments.id, second)))[0].status).toBe("approved");
  });

  it("tells the person who asked when it is declined, and nobody else", async () => {
    await markRead(t.accountant);
    const id = await journal(), number = (await t.db.select().from(s.journals).where(eq(s.journals.id, id)))[0].number;
    await act(t.approver, "journal", id, false, "Use account 6210");
    const mine = await myNotifications(t.accountant), who = t.users.find((u) => u.id === t.approver.userId)!.name;
    expect(mine.unread).toBe(1);
    expect(mine.items[0]).toMatchObject({ title: `Journal ${number} was declined`, body: "Use account 6210", href: `/gl/journals/${id}`, from: who, read: false });
    expect((await myNotifications(t.approver)).items).toHaveLength(0);
    // Only its owner can mark it as read.
    await markRead(t.approver, mine.items[0].id); expect((await myNotifications(t.accountant)).unread).toBe(1);
    await markRead(t.accountant, mine.items[0].id); expect((await myNotifications(t.accountant)).unread).toBe(0);

    const p = await t.period("2026-10"), req = await requestApproval(t.accountant, { kind: "period_close", periodId: p.id, reason: "Month-end done" });
    await act(t.admin, "request", req, false, "Payroll is missing");
    expect((await myNotifications(t.accountant)).items[0]).toMatchObject({ title: `Close period: ${p.name} was declined`, body: "Payroll is missing" });

    // Approving sends nothing, and a refused rejection leaves nothing behind.
    const before = (await myNotifications(t.accountant)).items.length, ok = await journal();
    await expect(act(t.approver, "journal", ok, false, " ")).rejects.toThrow(/Say why/);
    await act(t.approver, "journal", ok, true);
    expect((await myNotifications(t.accountant)).items).toHaveLength(before);
  });

  it("shows month requests to administrators and their own to everyone else", async () => {
    const p = await t.period("2026-11"), id = await requestApproval(t.accountant, { kind: "period_close", periodId: p.id, reason: "Month-end done" });
    expect((await find(t.accountant, "request", id))!.blocked).toMatch(/administrator/);
    expect(await find(t.approver, "request", id)).toBeUndefined();
    await expect(act(t.approver, "request", id, true)).rejects.toThrow(/not allowed/);
    expect((await find(t.admin, "request", id))!.blocked).toBeNull();
    await act(t.admin, "request", id, false, "Bank not reconciled");
    expect((await t.db.select().from(s.periods).where(eq(s.periods.id, p.id)))[0].status).toBe("open");
  });

  it("hides areas outside a person's responsibilities, and refuses decisions there", async () => {
    const id = await journal(), only = (p: string) => canOpen(p, ["INV_MGR"], "approver");
    expect((await inbox(t.approver, today, only)).some((i) => i.kind === "journal")).toBe(false);
    await expect(decide(t.approver, "journal", id, true, "", only)).rejects.toThrow(/responsibilities/);
    await expect(decide(t.approver, "payroll", 1, true, "", open(t.approver))).rejects.toThrow(/responsibilities/);
    await expect(decide(t.approver, "constructor" as never, 1, true, "", () => true)).rejects.toThrow(/Unknown/);
  });

  it("follows limits, several signatures and cover, matching what approving would do", async () => {
    await saveRule(t.admin, { document: "journal", kind: "level", level: 1, amount: "10000" });
    await saveRule(t.admin, { document: "journal", kind: "level", level: 2, amount: "10000", userId: t.admin.userId });
    const id = await journal(20000);
    expect(await find(t.approver, "journal", id)).toMatchObject({ blocked: null, last: false, signature: "1 of 2" });
    await act(t.approver, "journal", id, true);
    expect(await statusOf(id)).toBe("pending_approval");
    expect((await find(t.approver, "journal", id))!.blocked).toMatch(/You have signed/);
    await expect(act(t.approver, "journal", id, true)).rejects.toThrow(/already signed/);
    expect(await find(t.admin, "journal", id)).toMatchObject({ blocked: null, last: true, signature: "2 of 2" });
    await act(t.admin, "journal", id, true);
    expect(await statusOf(id)).toBe("approved");

    // The first signature must now come from the administrator, until they hand over.
    await saveRule(t.admin, { document: "payment", kind: "level", level: 1, amount: "0", userId: t.admin.userId });
    const v = (await t.party("V005")).id, bill = (await createBill(t.accountant, { vendorId: v, billDate: "2026-12-02", supplierInvoiceNo: "INBOX-2", lines: [{ itemId: (await t.item("SRV-LOG")).id, description: "x", quantity: 1, unitPrice: 1000 }] }))!;
    await postBill(t.accountant, bill);
    const [b] = await t.db.select().from(s.apBills).where(eq(s.apBills.id, bill));
    const pay = (await createPayment(t.accountant, { vendorId: v, paymentDate: "2026-12-10", bankAccountId: t.bank.id, allocations: [{ billId: bill, amount: b.total }] }))!.id;
    expect((await find(t.approver, "payment", pay))!.blocked).toMatch(/Waiting for/);
    await expect(act(t.approver, "payment", pay, true)).rejects.toThrow(/must come from/);
    await delegate(t.admin, { toUserId: t.approver.userId, startDate: today, endDate: today, reason: "Leave" });
    expect((await find(t.approver, "payment", pay))!.blocked).toBeNull();

    await saveRule(t.admin, { document: "journal", kind: "limit", amount: "1000", userId: t.approver.userId });
    const big = await journal(2000);
    expect((await find(t.approver, "journal", big))!.blocked).toMatch(/limit/);
    await expect(act(t.approver, "journal", big, true)).rejects.toThrow(/limit/);
  });
});
