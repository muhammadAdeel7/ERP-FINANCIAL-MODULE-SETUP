/** Recurring journals: each due date becomes a journal sent for approval; month-ends stay month-ends. */
import { describe, it, expect, beforeAll } from "vitest";
import { eq } from "drizzle-orm";
import * as s from "@/db/schema";
import { advance, createRecurring, runDueRecurring, setRecurringActive } from "@/domain/gl/recurring";
import { setup } from "./helpers";

let t: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => { t = await setup(); });

describe("recurring journals", () => {
  it("steps by month, quarter and year, keeping month-end", () => {
    expect(advance("2026-01-31", "monthly", 31)).toBe("2026-02-28");
    expect(advance("2026-02-28", "monthly", 31)).toBe("2026-03-31");
    expect(advance("2026-07-15", "quarterly", 15)).toBe("2026-10-15");
    expect(advance("2026-07-01", "yearly", 1)).toBe("2027-07-01");
  });

  it("creates each due journal once, sends it for approval, and can be paused", async () => {
    const rent = await t.account("6200"), cash = await t.account("1030");
    const r = await createRecurring(t.accountant, { name: "Office rent", description: "Office rent", frequency: "monthly", startOn: "2026-10-31", endOn: "2026-12-31",
      lines: [{ accountId: rent.id, debit: "50000", credit: 0 }, { accountId: cash.id, debit: 0, credit: "50000" }] });
    const first = await runDueRecurring(t.accountant, "2026-11-30");
    expect(first.errors).toEqual([]);
    expect(first.created).toHaveLength(2); // 31 Oct and 30 Nov
    expect((await runDueRecurring(t.accountant, "2026-11-30")).created).toHaveLength(0); // nothing twice
    const js = await t.db.select().from(s.journals).where(eq(s.journals.description, "Office rent (2026-11)"));
    expect(js[0]).toMatchObject({ status: "pending_approval", journalDate: "2026-11-30" });
    await setRecurringActive(t.accountant, r.id, false);
    expect((await runDueRecurring(t.accountant, "2027-01-31")).created).toHaveLength(0);
    await setRecurringActive(t.accountant, r.id, true);
    expect((await runDueRecurring(t.accountant, "2027-01-31")).created).toHaveLength(1); // 31 Dec, then it ends
    const [after] = await t.db.select().from(s.recurringJournals).where(eq(s.recurringJournals.id, r.id));
    expect(after).toMatchObject({ runs: 3, isActive: false });
  });

  it("rejects an unbalanced template and needs the journal right", async () => {
    const rent = await t.account("6200"), cash = await t.account("1030");
    const lines = [{ accountId: rent.id, debit: "100", credit: 0 }, { accountId: cash.id, debit: 0, credit: "90" }];
    await expect(createRecurring(t.accountant, { name: "x", description: "x", frequency: "monthly", startOn: "2026-12-01", lines })).rejects.toThrow(/not balanced/);
    await expect(createRecurring(t.approver, { name: "x", description: "x", frequency: "monthly", startOn: "2026-12-01", lines })).rejects.toThrow(/not allowed/);
  });
});
