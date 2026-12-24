/** Earlier years for records from an older system: adding them, opening and closing their months, and entering into them. */
import { beforeAll, expect, it } from "vitest";
import { asc, eq } from "drizzle-orm";
import * as s from "@/db/schema";
import { addEarlierYears, closeYearMonths, openAllPeriods, yearEndStatus } from "@/domain/close";
import { closePeriod } from "@/domain/gl/periods";
import { trialBalance } from "@/domain/reports";
import { checkUpload, importUpload } from "@/domain/upload";
import { kindDef } from "@/domain/upload/catalog";
import { matchColumns } from "@/domain/upload/kinds";
import { readTable } from "@/lib/read-table";
import { setup } from "./helpers";

let t: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => { t = await setup(); });
const map = (k: string, text: string) => matchColumns(kindDef(k)!, readTable(text).head), why = "Entering records from earlier years";
const months = () => t.db.select().from(s.periods).orderBy(asc(s.periods.startDate));
const journal = "Journal,Date,Description,Account,Debit,Credit\n1,2021-12-31,Old rent,6100,5000,\n1,,,1020,,5000\n2,2024-02-29,Old power,6110,700,\n2,,,1020,,700";

it("adds the years before the first, and old journals then go in under their own year", async () => {
  expect((await checkUpload(t.accountant, "journals", journal, map("journals", journal))).mistakes[0].text).toMatch(/No accounting period exists for 2021-12-31.*Open and close periods/);
  await expect(addEarlierYears(t.accountant, 5)).rejects.toThrow(/not allowed/); await expect(addEarlierYears(t.admin, 0)).rejects.toThrow(/1 to 10/);
  expect(await addEarlierYears(t.admin, 5)).toEqual(["FY2022", "FY2023", "FY2024", "FY2025", "FY2026"]); const all = await months(); expect(all).toHaveLength(72); expect(all[0]).toMatchObject({ startDate: "2021-07-01", status: "open" }); expect(all.find((p) => p.code === "2024-02")!.endDate).toBe("2024-02-29");
  expect(await importUpload(t.accountant, "journals", journal, map("journals", journal), "old.csv")).toMatchObject({ added: 2 });
  expect((await t.db.select().from(s.journals)).map((j) => j.number)).toEqual(["JV-2022-000001", "JV-2024-000001"]); expect((await yearEndStatus(t.admin)).map((y) => Number(y.profit))).toEqual([-5000, 0, -700, 0, 0, 0]);
  const tb = await trialBalance(t.admin, "2021-07-01", "2022-06-30"); expect(tb.lines.find((l) => l.code === "6100")!.closing).toBe("5000.00");
});
it("opens every closed month in one step and closes a finished year in one step", async () => {
  const p = (await months()).filter((x) => ["2026-07", "2026-08"].includes(x.code)); for (const x of p) await closePeriod(t.admin, x.id);
  await expect(openAllPeriods(t.accountant, why)).rejects.toThrow(/not allowed/); await expect(openAllPeriods(t.admin, "x")).rejects.toThrow(/10 characters/); expect(await openAllPeriods(t.admin, why)).toEqual(["Jul 2026", "Aug 2026"]); await expect(openAllPeriods(t.admin, why)).rejects.toThrow(/already open/);
  const fy = (await t.db.select().from(s.fiscalYears).where(eq(s.fiscalYears.code, "FY2022")))[0]; await expect(closeYearMonths(t.accountant, fy.id)).rejects.toThrow(/not allowed/); expect(await closeYearMonths(t.admin, fy.id)).toBe(12);
  const later = journal.replace("Old rent", "Late rent"); expect((await checkUpload(t.accountant, "journals", later, map("journals", later))).mistakes[0].text).toMatch(/Dec 2021 is closed/);
  const now = (await t.db.select().from(s.fiscalYears).where(eq(s.fiscalYears.code, "FY2027")))[0]; expect(await closeYearMonths(t.admin, now.id, "2026-09-15")).toBe(2);
});
it("refuses old taxed invoices and bills while no tax rate covers their date, so tax is never left out", async () => {
  for (const [k, text] of [["invoices", "Invoice,Customer,Date,Item,Quantity,Price\nO1,C001,2023-05-10,PUMP-01,1,100"], ["bills", "Bill,Supplier,Date,Item,Quantity,Price\nO1,V002,2023-05-10,PUMP-01,1,100"]] as const) {
    const r = await checkUpload(t.accountant, k, text, map(k, text)); expect(r.ready).toBe(0); expect(r.mistakes[0].text).toMatch(/sales tax code.*effective on 2023-05-10/);
  }
});
