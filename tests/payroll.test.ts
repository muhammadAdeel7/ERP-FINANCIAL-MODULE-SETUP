/** Payroll: tax and pay are worked out by hand, and after each step payroll must agree with the ledger. */
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import * as s from "@/db/schema";
import { D } from "@/domain/money";
import { yearTax } from "@/domain/pay/calc";
import * as people from "@/domain/pay/people";
import * as pay from "@/domain/pay/runs";
import { giveAdvance } from "@/domain/expenses";
import { reconciliations } from "@/domain/close";
import { alerts } from "@/domain/alerts";
import { canOpen, RESPONSIBILITIES } from "@/lib/responsibilities";
import { listDocuments, loadDocument } from "@/domain/documents";
import { journalByAccount, setup } from "./helpers";

let t: Awaited<ReturnType<typeof setup>>, A: number, B: number, jul: number, aug: number, sep: number, adv: number;
const item: Record<string, number> = {}, none = { items: [], advances: [] };
const slipOf = async (run: number, e: number) => (await pay.getRun(t.accountant, run))!.slips.find((x) => x.e.id === e)!.s;
const approve = async (run: number) => { await pay.submitRun(t.accountant, run); await pay.decideRun(t.approver, run, true); return (await pay.getRun(t.accountant, run))!; };
const rates = (x: Partial<Parameters<typeof people.saveRates>[1]> = {}) => ({ from: "2026-07", slabs: [["0", "0"], ["600000", "1"], ["1200000", "11"], ["2200000", "20"], ["3200000", "25"], ["4100000", "29"], ["5600000", "32"], ["7000000", "35"]].map(([over, rate]) => ({ over, rate })), eobiWage: "40000", eobiEmployer: "5", eobiEmployee: "1", sessiRate: "6", sessiLimit: "45000", ...x });

beforeAll(async () => {
  t = await setup(); for (const { c } of await people.listComponents(t.accountant)) item[c.name] = c.id;
  const dep = await t.db.select().from(s.departments), fin = dep.find((d) => d.code === "FIN")!.id, ops = dep.find((d) => d.code === "OPS")!.id;
  A = (await people.saveEmployee(t.accountant, { code: "E1", name: "Ahmed Khan", cnic: "4220112345671", iban: "PK36SCBL0000001123456702", departmentId: fin, joinDate: "2024-01-01", eobi: true, pfEmployee: "5", pfEmployer: "5", gratuity: true }, null,
    { from: "2026-07", basic: "100,000", items: [{ componentId: item["House rent allowance"], amount: "40000" }, { componentId: item["Medical allowance"], amount: "10000" }] }))!;
  B = (await people.saveEmployee(t.accountant, { code: "E2", name: "Bushra Ali", departmentId: ops, joinDate: "2026-07-16", sessi: true }, null, { from: "2026-07", basic: "62000", items: [] }))!;
});
afterEach(async () => {
  for (const m of ["2026-07", "2026-08", "2026-09", "2026-10"]) for (const r of (await reconciliations(t.accountant, (await t.period(m)).id)).rows.filter((x) => x.area.startsWith("pay_"))) expect([m, r.label, r.difference]).toEqual([m, r.label, "0.00"]);
});

describe("Set-up", () => {
  it("slabs give the published yearly tax", async () => {
    const { slabs } = (await people.listRates(t.accountant))[0];
    expect(["600000", "1200000", "1680000", "2200000", "3200000", "4100000", "5600000", "7000000", "8000000"].map((x) => yearTax(D(x), slabs).toFixed(0))).toEqual(["0", "6000", "58800", "116000", "316000", "541000", "976000", "1424000", "1774000"]);
  });
  it("payroll will not run on a missing EOBI wage", async () => {
    await expect(pay.createRun(t.accountant, { month: "2026-07" })).rejects.toThrow(/EOBI/);
    await people.saveRates(t.accountant, rates()); expect((await people.listRates(t.accountant))[0].slabs.at(-1)).toEqual({ over: "7000000", fixed: "1424000.00", rate: "35" });
  });
  it("the same bank account, CNIC or a wrong IBAN is refused", async () => {
    const x = { code: "E9", name: "Copy", joinDate: "2026-07-01" }, sal = { from: "2026-07", basic: "1", items: [] };
    await expect(people.saveEmployee(t.accountant, { ...x, iban: "PK36SCBL0000001123456702" }, null, sal)).rejects.toThrow(/Ahmed Khan/);
    await expect(people.saveEmployee(t.accountant, { ...x, cnic: "42201-1234567-1" }, null, sal)).rejects.toThrow(/Ahmed Khan/);
    await expect(people.saveEmployee(t.accountant, { ...x, iban: "PK37SCBL0000001123456702" }, null, sal)).rejects.toThrow(/IBAN/);
    await expect(people.saveEmployee(t.taxFiler, x, null, sal)).rejects.toThrow(/not allowed/);
  });
  it("pay items cannot use accounts payroll or the bank keeps", async () => {
    for (const code of ["2300", "2170", "1130", "1030"]) await expect(people.saveComponent(t.accountant, { name: "X", kind: "deduction", accountId: (await t.account(code)).id, isActive: true })).rejects.toThrow(/kept by another|Choose an account/);
  });
});

describe("July", () => {
  it("works out full and part months", async () => {
    jul = (await pay.createRun(t.accountant, { month: "2026-07" }))!; const a = await slipOf(jul, A), b = await slipOf(jul, B);
    // 140,000 a month is taxable (medical is within 10% of basic): 1,680,000 a year, tax 58,800, 4,900 a month.
    expect(a).toMatchObject({ gross: "150000.00", taxable: "140000.00", incomeTax: "4900.00", deductions: "10300.00", net: "139700.00", employerCost: "15333.33" });
    // 16 of 31 days: 32,000. The year is 32,000 + 11 x 62,000 = 714,000, tax 1,140, 95 a month.
    expect(b).toMatchObject({ employedDays: 16, gross: "32000.00", incomeTax: "95.00", net: "31905.00", employerCost: "1920.00" });
  });
  it("needs a second person, then posts department totals without names", async () => {
    await pay.submitRun(t.accountant, jul); await expect(pay.decideRun(t.accountant, jul, true)).rejects.toThrow(/not allowed/); await pay.decideRun(t.approver, jul, false, "Check"); const g = await approve(jul);
    expect(await journalByAccount(t.db, g.r.journalId!)).toEqual({ "6000": "182000.00", "6010": "2000.00", "6020": "1920.00", "6030": "13333.33", "2170": "-4995.00", "2310": "-2400.00", "2320": "-1920.00", "2330": "-10000.00", "2370": "-8333.33", "2300": "-171605.00" });
    const l = await t.db.select().from(s.journalLines).where(eq(s.journalLines.journalId, g.r.journalId!)); expect(l.some((x) => /Ahmed|Bushra/.test(x.description ?? ""))).toBe(false); expect(l.filter((x) => D(x.debit).gt(0)).every((x) => x.departmentId)).toBe(true);
  });
  it("posted pay is locked", async () => {
    await expect(pay.saveSlip(t.accountant, (await slipOf(jul, A)).id, none)).rejects.toThrow(/no longer a draft/);
    await expect(people.changeSalary(t.accountant, A, { from: "2026-07", basic: "1", items: [], reason: "x" })).rejects.toThrow(/already posted/);
    const e = (await people.getEmployee(t.accountant, B))!.e; await expect(people.saveEmployee(t.accountant, { ...e, joinDate: "2026-07-01" }, B)).rejects.toThrow(/Reverse that payroll/);
  });
  it("pays people in parts and deposits each deduction once", async () => {
    const pays = { date: "2026-08-03", bankAccountId: t.bank.id }, b = await slipOf(jul, B);
    await expect(pay.payRun(t.accountant, jul, { kind: "tax", ...pays })).rejects.toThrow(/challan/);
    const p = (await pay.payRun(t.accountant, jul, { kind: "salary", ...pays, slipIds: [b.id] }))!; expect((await pay.getRun(t.accountant, jul))!.owed[0]).toMatchObject({ total: "171605.00", left: "139700.00" });
    await pay.cancelPayrollPayment(t.approver, p, "2026-08-04", "Returned by the bank"); expect((await pay.getRun(t.accountant, jul))!.owed[0].left).toBe("171605.00");
    await pay.payRun(t.accountant, jul, { kind: "salary", ...pays, date: "2026-08-04" }); await expect(pay.payRun(t.accountant, jul, { kind: "salary", ...pays })).rejects.toThrow(/at least one person/);
    for (const kind of ["tax", "eobi", "sessi", "pf"]) await pay.payRun(t.accountant, jul, { kind, ...pays, reference: `C-${kind}` });
    await expect(pay.payRun(t.accountant, jul, { kind: "tax", ...pays, reference: "again" })).rejects.toThrow(/Nothing is left/);
    await expect(pay.reverseRun(t.approver, jul, "2026-08-05", "x")).rejects.toThrow(/Cancel those payments/);
  });
});

describe("August", () => {
  it("months go in order", async () => {
    await expect(pay.createRun(t.accountant, { month: "2026-09" })).rejects.toThrow(/Next is August/); await expect(pay.createRun(t.accountant, { month: "2026-07" })).rejects.toThrow(/already exists/);
    aug = (await pay.createRun(t.accountant, { month: "2026-08" }))!;
  });
  it("spreads the tax on a bonus, and takes off unpaid days and an advance", async () => {
    adv = (await giveAdvance(t.accountant, { employee: "Ahmed Khan", purpose: "Personal", date: "2026-08-10", amount: "30000", bankAccountId: t.bank.id }))!;
    const a = (await slipOf(aug, A)).id, b = (await slipOf(aug, B)).id;
    await expect(pay.saveSlip(t.accountant, b, { items: [], advances: [{ advanceId: adv, amount: "1" }] })).rejects.toThrow(/not given to this employee/);
    await expect(pay.saveSlip(t.accountant, a, { items: [], advances: [{ advanceId: adv, amount: "30001" }] })).rejects.toThrow(/Only Rs/);
    await pay.saveSlip(t.accountant, a, { items: [{ componentId: item.Bonus, amount: "100000" }], advances: [{ advanceId: adv, amount: "10000" }] }); await pay.saveSlip(t.accountant, b, { ...none, unpaidDays: "2" });
    // 1,780,000 a year, tax 69,800, less 4,900 already taken, over 11 months.
    expect(await slipOf(aug, A)).toMatchObject({ gross: "250000.00", incomeTax: "5900.00", net: "228700.00" });
    // 29 of 31 days: 58,000. The year is 710,000, tax 1,100, less 95, over 11 months.
    expect(await slipOf(aug, B)).toMatchObject({ gross: "58000.00", incomeTax: "91.00" });
  });
  it("posting recovers the advance and reversing gives it back", async () => {
    const left = async () => (await t.db.select().from(s.employeeAdvances).where(eq(s.employeeAdvances.id, adv)))[0].settled;
    let g = await approve(aug); expect(await journalByAccount(t.db, g.r.journalId!)).toMatchObject({ "6040": "100000.00", "1130": "-10000.00" }); expect(await left()).toBe("10000.00");
    await pay.reverseRun(t.approver, aug, "2026-09-02", "Wrong bonus"); expect(await left()).toBe("0.00");
    aug = (await pay.createRun(t.accountant, { month: "2026-08" }))!; const a = (await slipOf(aug, A)).id; expect((await slipOf(aug, A)).incomeTax).toBe("4900.00");
    await expect(pay.saveSlip(t.accountant, a, { ...none, taxManual: "0" })).rejects.toThrow(/by hand/); await pay.saveSlip(t.accountant, a, { items: [{ componentId: item["Other deduction"], amount: "150000" }], advances: [] });
    await expect(pay.submitRun(t.accountant, aug)).rejects.toThrow(/more than their pay/); await pay.saveSlip(t.accountant, a, none); g = await approve(aug); expect(g.previous).toBe("2026-07"); expect(g.slips[0].before).toBe("139700.00");
    expect((await alerts(t.accountant, "2026-09-05")).filter((x) => x.area === "Payroll").length).toBeGreaterThan(1);
  });
});

describe("September", () => {
  it("a raise starts next month and a leaver is settled, with gratuity limited to what was set aside", async () => {
    await people.changeSalary(t.accountant, B, { from: "2026-09", basic: "70000", items: [], reason: "Yearly review" });
    const e = (await people.getEmployee(t.accountant, A))!.e; await people.saveEmployee(t.accountant, { ...e, leaveDate: "2026-09-15" }, A);
    sep = (await pay.createRun(t.accountant, { month: "2026-09" }))!; const a = await slipOf(sep, A); expect(a).toMatchObject({ employedDays: 15, gross: "75000.00", incomeTax: "0.00" }); expect(a.calc.monthsLeft).toBe(1);
    expect((await slipOf(sep, B)).gross).toBe("70000.00");
    // Set aside: 8,333.33 twice, and 50,000 / 12 this month.
    await pay.saveSlip(t.accountant, a.id, { items: [{ componentId: item["Gratuity paid"], amount: "20833.34" }], advances: [] }); await expect(pay.submitRun(t.accountant, sep)).rejects.toThrow(/20,833.33/);
    await pay.saveSlip(t.accountant, a.id, { items: [{ componentId: item["Gratuity paid"], amount: "20833.33" }], advances: [] }); await approve(sep); expect((await pay.gratuityHeld(t.db, t.company.id)).get(A)!.toFixed(2)).toBe("0.00");
  });
  it("October has only the person still employed, and the year report adds up", async () => {
    const oct = (await pay.createRun(t.accountant, { month: "2026-10" }))!; expect((await pay.getRun(t.accountant, oct))!.slips.map((x) => x.e.code)).toEqual(["E2"]); await pay.cancelRun(t.accountant, oct, "Test");
    const y = await pay.yearReport(t.accountant, 2027), b = y.people.find((p) => p.e.id === B)!; expect(b).toMatchObject({ months: 3, gross: "164000.00" }); expect(y.months).toEqual(["2026-07", "2026-08", "2026-09"]);
  });
  it("pay from before this system counts towards the year's tax", async () => {
    const c = (await people.saveEmployee(t.accountant, { code: "E3", name: "Chand Raza", joinDate: "2026-10-01", openingYear: 2027, openingTaxable: "300000", openingTax: "9000" }, null, { from: "2026-10", basic: "200000", items: [] }))!;
    // 300,000 + 9 x 200,000 = 2,100,000: tax 105,000, less 9,000, over 9 months = 10,667.
    const oct = (await pay.createRun(t.accountant, { month: "2026-10" }))!; expect((await slipOf(oct, c)).incomeTax).toBe("10667.00");
  });
});

describe("Confidentiality and payslips", () => {
  it("only the Payroll Manager menu opens payroll pages, payslips and downloads", () => {
    const paths = ["/pay/runs", "/pay/runs/1/2", "/pay/employees/1", "/pay/rates", "/pay/reports", "/print/payslip/1", "/export/payroll", "/export/salary-bank", "/export/payroll-year"], others = RESPONSIBILITIES.map((r) => r.code).filter((c) => c !== "PAY_MGR");
    for (const p of paths) { expect([p, canOpen(p, ["PAY_MGR"], "accountant")]).toEqual([p, true]); expect([p, canOpen(p, others, "admin")]).toEqual([p, false]); }
  });
  it("prints a payslip for posted payroll only", async () => {
    const d = (await loadDocument({ ...t.accountant, company: t.company }, "payslip", (await slipOf(jul, A)).id))!; expect(d.totals.slice(2)).toEqual([["Net pay", "139,700.00", true], ["Taxable pay, tax year 2027 so far", "140,000.00"], ["Income tax so far", "4,900.00"]]); expect(d.meta.find((m) => m[0] === "Bank account")![1]).toBe("…6702");
    const oct = (await pay.listRuns(t.accountant)).find((r) => r.r.status === "draft")!.r.id; expect(await loadDocument({ ...t.accountant, company: t.company }, "payslip", (await slipOf(oct, B)).id)).toBeNull(); expect((await listDocuments(t.accountant, { kind: "payslip" })).length).toBe(6);
  });
});
