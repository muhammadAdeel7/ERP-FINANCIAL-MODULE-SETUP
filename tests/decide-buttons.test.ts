/** Each page offers only what the signed-in person may do: the preparer waits, the approver decides. */
import { describe, it, expect, beforeAll, vi } from "vitest";
import { eq } from "drizzle-orm";
import { isValidElement, type ReactNode } from "react";
import * as s from "@/db/schema";
import type { Ctx } from "@/domain/core/context";
import { createBill, postBill } from "@/domain/ap/bills";
import { createPayment } from "@/domain/ap/payments";
import { createJournal, rejectJournal, submitJournal } from "@/domain/gl/journals";
import { ActionButton } from "@/components/client";
import { setup } from "./helpers";

const session = vi.hoisted(() => ({ ctx: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/session",() => ({ getCtx: async () => session.ctx }));
import JournalPage from "@/app/(app)/gl/journals/[id]/page";
import PaymentPage from "@/app/(app)/ap/payments/[id]/page";

let t: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => { t = await setup(); });

/** The labels of the action buttons in what a page returns, including those passed as props. */
function buttons(n: ReactNode | unknown): string[] {
  if (Array.isArray(n)) return n.flatMap(buttons);
  if (!isValidElement<Record<string, unknown>>(n)) return [];
  if (n.type === ActionButton) return [String(n.props.children)];
  return Object.values(n.props).flatMap(buttons);
}
const shown = async (page: typeof JournalPage, ctx: Ctx, id: number) => { session.ctx = ctx; return buttons(await page({ params: Promise.resolve({ id: String(id) }) })); };

describe("buttons on a document waiting for approval", () => {
  it("journal: the preparer cannot decide, the approver can", async () => {
    const j = (await createJournal(t.admin, { journalDate: "2026-12-02", description: "Buttons", lines: [{ accountCode: "6200", debit: 50 }, { accountCode: "1020", credit: 50 }] }))!;
    expect(await shown(JournalPage, t.admin, j.id)).toEqual(["Copy", "Submit for approval", "Discard"]);
    await submitJournal(t.admin, j.id);
    expect(await shown(JournalPage, t.admin, j.id)).toEqual(["Copy"]);
    expect(await shown(JournalPage, t.accountant, j.id)).toEqual(["Copy"]);
    expect(await shown(JournalPage, t.approver, j.id)).toEqual(["Approve", "Send back"]);
    await rejectJournal(t.approver, j.id, "Wrong account");
    expect(await shown(JournalPage, t.approver, j.id)).toEqual([]);
  });

  it("payment: the preparer can only cancel, the approver can approve or reject", async () => {
    const vendorId = (await t.party("V001")).id;
    const bill = (await createBill(t.accountant, { vendorId, billDate: "2026-12-02", supplierInvoiceNo: "BTN-1", lines: [{ itemId: (await t.item("SRV-LOG")).id, description: "Freight", quantity: 1, unitPrice: 1000 }] }))!;
    await postBill(t.accountant, bill);
    const [b] = await t.db.select().from(s.apBills).where(eq(s.apBills.id, bill)), [bank] = await t.db.select().from(s.bankAccounts);
    await createPayment(t.admin, { vendorId, paymentDate: "2026-12-03", bankAccountId: bank.id, allocations: [{ billId: bill, amount: b.total }] });
    const [p] = await t.db.select().from(s.apPayments).where(eq(s.apPayments.createdBy, t.admin.userId)).orderBy(s.apPayments.id).then((r) => r.filter((x) => x.status === "pending_approval").slice(-1));
    expect(await shown(PaymentPage, t.admin, p.id)).toEqual(["Cancel"]);
    expect(await shown(PaymentPage, t.approver, p.id)).toEqual(["Approve", "Reject"]);
  });
});
