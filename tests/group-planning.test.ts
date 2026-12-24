/** Group accounts, cost accounting, planning, the report builder, deferred tax and posting checks. */
import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import * as s from "@/db/schema";
import { D } from "@/domain/money";
import * as g from "@/domain/consolidation";
import * as cost from "@/domain/cost";
import * as plan from "@/domain/planning";
import * as rb from "@/domain/report-builder";
import { controlChecks } from "@/domain/controls";
import { deferredTax, postDeferredTax } from "@/domain/tax/deferred";
import { addAsset, listCategories, runDepreciation } from "@/domain/fa/assets";
import { journalByAccount, poster, setup } from "./helpers";

describe("Group accounts", () => {
  let t: Awaited<ReturnType<typeof setup>>, post: ReturnType<typeof poster>, run: number; const e: Record<string, number> = {};
  const LKR = "code,name,debit,credit\n1030,Bank,\"160,000\",\n3000,Capital,,100000\n4000,Sales,,100000\n5000,Cost,40000,";
  beforeAll(async () => {
    t = await setup(); post = poster(t); const inv = (await t.account("1710")).id; await post("2026-07-01", [["1030", 1000000], ["3000", -1000000]]); await post("2026-07-01", [["1710", 148000], ["1030", -148000]]);
    const add = async (code: string, x: Partial<Parameters<typeof g.saveEntity>[1]>) => { e[code] = await g.saveEntity(t.accountant, { code, name: `${code} Ltd`, ownership: "100", method: "full", currency: "PKR", acquiredOn: "2026-07-01", investmentAccountId: inv, ...x }); };
    await add("LHR", { ownership: "80", investmentCost: "90000", netAssetsAcquired: "100000" }); await add("USA", { currency: "USD", investmentCost: "28000", netAssetsAcquired: "28000", accountMap: "CASH = 1030" }); await add("ASC", { ownership: "30", method: "equity", investmentCost: "30000", netAssetsAcquired: "100000" });
  });
  it("refuses control it does not have and trial balances that do not balance", async () => {
    await expect(g.saveEntity(t.accountant, { code: "X", name: "X", ownership: "40", method: "full", currency: "PKR", acquiredOn: "2026-07-01" })).rejects.toThrow(/needs control/);
    run = await g.createRun(t.accountant, { fromDate: "2026-07-01", asOf: "2026-12-31" }); await expect(g.savePack(t.accountant, run, { entityId: e.LHR, text: "1030,Bank,100,\n3000,Capital,,90" })).rejects.toThrow(/does not balance/);
    await expect(g.savePack(t.accountant, run, { entityId: e.LHR, text: "9999,Odd,100,\n3000,Capital,,100" })).rejects.toThrow(/9999/); await expect(g.submitRun(t.accountant, run)).rejects.toThrow(/missing for/);
  });
  it("goodwill, minority, translation and equity method all agree with figures worked out by hand", async () => {
    await g.savePack(t.accountant, run, { entityId: e.LHR, text: LKR }); await g.savePack(t.accountant, run, { entityId: e.USA, text: "CASH,Bank,150,\n3000,Capital,,100\n4000,Sales,,50", closingRate: "300", averageRate: "290", equityRate: "280" }); await g.savePack(t.accountant, run, { entityId: e.ASC, text: "1030,Bank,120000,\n3000,Capital,,100000\n4000,Sales,,20000" });
    const { result: r } = await g.getRun(t.accountant, run), at = (c: string) => r.lines.find((l) => l.code === c)?.total;
    expect(r).toMatchObject({ profit: "80500.00", minorityProfit: "12000.00", ownersProfit: "68500.00", assets: "1103000.00", equity: "1103000.00", balanced: true }); expect([at(g.GOODWILL), at(g.MINORITY), at(g.TRANSLATION), at("1710"), at("7040")]).toEqual(["10000.00", "-32000.00", "-2500.00", "36000.00", "-6000.00"]);
    expect(r.detail.find((d) => d.code === "LHR")).toMatchObject({ goodwill: "10000.00", minority: "32000.00", profit: "60000.00" });
  });
  it("eliminations must balance; a second person approves; approved figures do not move", async () => {
    await expect(g.addAdjustment(t.accountant, run, { description: "Sales between companies", lines: [{ code: "4000", debit: "5000" }, { code: "5000", credit: "4000" }] })).rejects.toThrow(/equal/);
    await g.addAdjustment(t.accountant, run, { description: "Sales between companies", lines: [{ code: "4000", debit: "5000" }, { code: "5000", credit: "5000" }] }); expect((await g.getRun(t.accountant, run)).result.profit).toBe("80500.00");
    await g.submitRun(t.accountant, run); await expect(g.addAdjustment(t.accountant, run, { description: "Late", lines: [{ code: "4000", debit: "1" }, { code: "5000", credit: "1" }] })).rejects.toThrow(/cannot be changed/);
    await expect(g.decideRun({ ...t.accountant, role: "approver" }, run, true)).rejects.toThrow(/someone else/); await g.decideRun(t.approver, run, true); await post("2026-12-30", [["6240", 700], ["1030", -700]]); expect((await g.getRun(t.accountant, run)).result.assets).toBe("1103000.00");
  });
  it("next period: earlier profit is in reserves and the cash flow explains the change in cash", async () => {
    const r2 = await g.createRun(t.accountant, { fromDate: "2027-01-01", asOf: "2027-06-30" }); await g.savePack(t.accountant, r2, { entityId: e.LHR, text: "1030,Bank,200000,\n3000,Capital,,100000\n3040,Retained,,60000\n4000,Sales,,40000" });
    await g.savePack(t.accountant, r2, { entityId: e.USA, text: "CASH,Bank,150,\n3000,Capital,,100\n3040,Retained,,50", closingRate: "300", averageRate: "300", equityRate: "280" }); await g.savePack(t.accountant, r2, { entityId: e.ASC, text: "1030,Bank,120000,\n3000,Capital,,100000\n3040,Retained,,20000" });
    const { result: r } = await g.getRun(t.accountant, r2), cash = Object.fromEntries(r.cash!.map((c) => [c.label, c.amount])); expect(r).toMatchObject({ profit: "40000.00", minorityProfit: "8000.00", balanced: true });
    expect(cash["Cash at the start"]).toBe("1057000.00"); expect(cash["Cash at the end"]).toBe("1096300.00"); expect(cash["Change in cash"]).toBe("39300.00"); expect(cash["Operating activities"]).toBe("40000.00"); 
  });
});

describe("Cost accounting, planning and reports", () => {
  let t: Awaited<ReturnType<typeof setup>>, post: ReturnType<typeof poster>; const d: Record<string, number> = {}; const A = ["2026-08-01", "2026-08-31"] as const;
  beforeAll(async () => {
    t = await setup(); post = poster(t); for (const x of await t.db.select().from(s.departments)) d[x.code] = x.id;
    await post("2026-08-12", [["6240", 90000, { departmentId: d.IT }], ["1030", -90000]]); await post("2026-08-13", [["4000", -500000, { departmentId: d.OPS }], ["1030", 500000]]); await post("2026-08-14", [["5000", 200000, { departmentId: d.OPS }], ["1030", -200000]]);
  });
  it("shares a department's cost once a month and undoes it", async () => {
    const base = { name: "Insurance", sourceDepartmentId: d.IT, accountFrom: "6240", accountTo: "6240", basis: "percent" }; await expect(cost.saveAllocation(t.accountant, { ...base, targets: [{ departmentId: d.HR, value: "60" }, { departmentId: d.OPS, value: "50" }] })).rejects.toThrow(/more than 100/);
    const r = await cost.saveAllocation(t.accountant, { ...base, targets: [{ departmentId: d.HR, value: "40" }, { departmentId: d.OPS, value: "60" }] }), p = (await t.period("2026-08")).id; const run = await cost.runAllocation(t.accountant, r, p); await expect(cost.runAllocation(t.accountant, r, p)).rejects.toThrow(/already been run/);
    const c = await cost.centreReport(t.accountant, ...A), of = (k: string) => c.rows.find((x) => x.d.id === d[k])!; expect([of("IT").cost, of("HR").cost, of("OPS").cost, of("OPS").result]).toEqual(["0.00", "36000.00", "254000.00", "246000.00"]); expect(c.company.result).toBe("210000.00");
    await cost.reverseAllocation(t.accountant, run, "Wrong split"); expect((await cost.centreReport(t.accountant, ...A)).rows.find((x) => x.d.id === d.IT)!.cost).toBe("90000.00"); await cost.runAllocation(t.accountant, r, p); expect((await cost.listAllocations(t.accountant)).runs).toHaveLength(2);
    const rev = await cost.saveAllocation(t.accountant, { ...base, name: "On sales", basis: "revenue", targets: [{ departmentId: d.HR, value: "" }] }); await expect(cost.previewAllocation(t.accountant, rev, p)).rejects.toThrow(/had sales/);
  });
  it("adds lower centres into higher ones, never in a circle", async () => {
    await cost.saveCentre(t.accountant, d.OPS, { kind: "profit", parentId: d.FIN }); await expect(cost.saveCentre(t.accountant, d.FIN, { kind: "cost", parentId: d.OPS })).rejects.toThrow(/below itself/); expect((await cost.centreReport(t.accountant, ...A)).rows.find((x) => x.d.id === d.FIN)).toMatchObject({ depth: 0, ownCost: "0.00", result: "246000.00" });
  });
  it("break-even: 90,000 fixed ÷ 60% = 150,000 of sales", async () => {
    expect(await cost.breakEven(t.accountant, ...A)).toMatchObject({ sales: "500000.00", variable: "200000.00", fixed: "90000.00", ratio: "60.0", breakEven: "150000.00", safety: "70.0", profit: "210000.00" });
    await cost.setBehaviour(t.accountant, (await t.account("6240")).id, "variable"); expect(await cost.breakEven(t.accountant, ...A)).toMatchObject({ variable: "290000.00", fixed: "0.00", breakEven: "0.00" });
  });
  it("scenarios: profit, cash and balance sheet always agree", async () => {
    const mk = async (name: string, drivers: object, months = 3) => (await plan.getScenario(t.accountant, (await plan.saveScenario(t.accountant, { name, kind: "expected", startDate: "2026-09-01", months, drivers }))!))!;
    const a = await mk("Same again", {}); expect(a.basedOn.months).toBe(1); expect(a).toMatchObject({ totals: { revenue: "1500000.00", profit: "630000.00", cash: "840000.00" }, agrees: true });
    const b = await mk("Slow payers", { collectionDays: "30", capex: "120000" }); expect(b.rows.map((r) => r.cash)).toEqual(["-120000.00", "50000.00", "220000.00"]); expect(b.lowest).toEqual({ month: "2026-09", cash: "-120000.00" }); expect(b.agrees).toBe(true);
    const c = await mk("Growth", { revenueGrowth: "20", costOfSales: "50", costGrowth: "10", oneOff: "25000", paymentDays: "45" }, 12); expect(c.rows[11].revenue).toBe("600000.00"); expect(c.rows[11].cost).toBe("300000.00"); expect(c.agrees).toBe(true); expect(await plan.compareScenarios(t.accountant)).toHaveLength(3);
    await expect(plan.saveScenario(t.accountant, { name: "Bad", kind: "best", startDate: "2026-09-01", months: 3, drivers: { costOfSales: "900" } })).rejects.toThrow(/between/);
  });
  it("designed reports total to the ledger, and only listed fields are accepted", async () => {
    const def = rb.cleanDef({ rows: "department", columns: "class", measure: "income", classes: ["revenue", "cost_of_sales", "operating_expense"] }), r = await rb.runReport(t.accountant, def, ...A); expect(r.total).toBe("210000.00"); expect(r.cols).toEqual(["cost of sales", "operating expense", "revenue"]); expect(r.rows.find((x) => x.name === "Human Resources")!.total).toBe("-36000.00");
    for (const rows of ["account", "category", "location", "project", "party", "month", "quarter", "source"]) expect((await rb.runReport(t.accountant, rb.cleanDef({ rows, columns: rows === "month" ? "quarter" : "month" }), ...A)).total, rows).toBe("0.00");
    expect((await rb.runReport(t.accountant, rb.cleanDef({ rows: "account", measure: "count", accountFrom: "4000", accountTo: "4000" }), ...A)).total).toBe("1"); expect(() => rb.cleanDef({ rows: "users.password_hash" })).toThrow(); expect(() => rb.cleanDef({ rows: "constructor" })).toThrow(); expect(() => rb.cleanDef({ accountFrom: "1; drop" })).toThrow();
    const x = (await rb.saveReport(t.accountant, "By department", def))!; await expect(rb.deleteReport(t.approver, x)).rejects.toThrow(/Only the person/); await expect(rb.saveReport(t.approver, "By department", def)).rejects.toThrow(/Someone else/); await rb.deleteReport(t.accountant, x); expect(await rb.listReports(t.accountant)).toHaveLength(0);
  });
  it("deferred tax follows book value against tax value, and posts once", async () => {
    const office = (await listCategories(t.accountant)).find((x) => x.code === "OFFICE")!; await addAsset(t.accountant, { description: "Machines", categoryId: office.id, inServiceDate: "2026-07-01", cost: "600000", offsetAccountId: (await t.account("1570")).id }); await runDepreciation(t.accountant, (await t.period("2027-06")).id);
    const x = await deferredTax(t.accountant, "2027-06-30", "29"); expect(x.rows[0]).toMatchObject({ book: "480000.00", tax: "510000.00", difference: "-30000.00", effect: "-8700.00" }); await expect(postDeferredTax(t.accountant, "2027-06-30", "29")).rejects.toThrow(/not allowed/);
    const j = await postDeferredTax(t.approver, "2027-06-30", "29"); expect(await journalByAccount(t.db, j)).toEqual({ "1280": "8700.00", "8020": "-8700.00" }); await expect(postDeferredTax(t.approver, "2027-06-30", "29")).rejects.toThrow(/already/);
  });
  it("flags unusual journals", async () => {
    for (let i = 0; i < 2; i++) await post("2026-10-04", [["6310", 200000], ["1030", -200000]], { description: "Gift" }); // 4 October 2026 is a Sunday
    const c = (await controlChecks(t.accountant, "2026-10-01", "2026-10-31")).map((x) => x.check); for (const k of ["Dated on a Sunday", "Round amount", "Little explanation", "Possible duplicate"]) expect(c).toContain(k); expect(D(c.length).gte(7)).toBe(true);
    expect((await t.db.select().from(s.auditLog).where(eq(s.auditLog.entity, "allocation"))).length).toBeGreaterThan(3);
  });
});