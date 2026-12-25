import { beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import * as s from "@/db/schema";
import { D, sum } from "@/domain/money";
import { executiveKpis, expenseByDepartment, monthlyCashFlow, monthlyProfit } from "@/domain/analytics";
import { balanceSheet, incomeStatement, openItems } from "@/domain/reports";
import { createInvoice, postInvoice } from "@/domain/ar/invoices";
import { binsOf, boardContext, boardPeople, deleteBoard, getBoard, listBoards, rangeOf, runBoard, saveBoard } from "@/domain/dashboards";
import { FIGURES, READY, SPLITS, cleanBoard, fits, isBalance, isTime, splitsFor, usesBudget, type Chart, type Split, type Widget } from "@/lib/board-fields";
import { canOpen } from "@/lib/responsibilities";
import { addMonths } from "@/domain/core/dates";
import { poster, setup } from "./helpers";

let t: Awaited<ReturnType<typeof setup>>, start: string, end: string, fy: string, dept: { id: number; name: string }[];
const item = (chart: Chart, figures: string[], by: Split = "none", more: Partial<Widget> = {}) => ({ id: "a", chart, figures, by, top: 25, ...more });
const board = (w: object, more: object = {}) => cleanBoard({ period: "ytd", widgets: [w], ...more });
const one = async (w: object, more: object = {}) => (await runBoard(t.accountant, board(w, more))).a;

beforeAll(async () => {
  t = await setup(); const post = poster(t), c = await boardContext(t.accountant); fy = c.fyStart; start = c.period.startDate; end = c.period.endDate;
  dept = await t.db.select({ id: s.departments.id, name: s.departments.name }).from(s.departments).where(eq(s.departments.companyId, t.company.id));
  await post(start, [["1030", 500000], ["4000", -500000, { departmentId: dept[0].id }]]);
  await post(start, [["5000", 180000, { departmentId: dept[0].id }], ["1030", -180000]]);
  await post(start, [["6000", 90000, { departmentId: dept[1].id }], ["6100", 30000], ["1030", -120000]]);
  await post(start, [["6400", 10000, { departmentId: dept[1].id }], ["1620", -10000]]);
  await post(start, [["6110", 50000], ["2020", -50000]]);
  await post(start, [["7100", 7000], ["1030", -7000]]);
  const cust = (await t.db.select().from(s.parties).where(and(eq(s.parties.companyId, t.company.id), eq(s.parties.isCustomer, true)))), acc = await t.account("4010");
  for (const [i, amount] of [[0, "70000"], [1, "25000"]] as const) {
    const inv = await createInvoice(t.accountant, { customerId: cust[i].id, invoiceDate: start, dueDate: start, placeOfSupply: cust[i].province ?? "sindh", departmentId: dept[0].id, lines: [{ description: "Work", kind: "service", taxCategory: "exempt", quantity: "1", unitPrice: amount, accountId: acc.id }] } as never);
    await postInvoice(t.accountant, inv);
  }
});

describe("dashboard figures agree with the books", () => {
  it("match the income statement, balance sheet and existing dashboards", async () => {
    const is = await incomeStatement(t.accountant, fy, end), k = await executiveKpis(t.accountant), bs = await balanceSheet(t.accountant, end, fy) as unknown as Record<string, unknown>;
    const want: Record<string, string> = { revenue: is.revenue.total, costOfSales: is.cos.total, operatingExpenses: is.opex.total, grossProfit: is.grossProfit, operatingProfit: is.operatingProfit, netProfit: is.profitAfterTax, expenses: k.expensesYtd, cash: k.cash, receivables: k.ar, payables: k.ap, currentAssets: k.currentAssets, currentLiabilities: k.currentLiabilities };
    expect(D(is.revenue.total).gt(0)).toBe(true); expect(bs).toBeTruthy();
    for (const [key, v] of Object.entries(want)) expect([key, (await one(item("number", [key]))).values[0][0]]).toEqual([key, D(v).toFixed(2)]);
    expect(D((await one(item("number", ["grossMargin"]))).values[0][0]!).toFixed(1)).toBe(k.grossMarginPct);
    expect(D((await one(item("number", ["currentRatio"]))).values[0][0]!).toFixed(2)).toBe(k.currentRatio);
    const dso = (await one(item("number", ["dso"]))).values[0][0]; expect(dso && D(dso).toFixed(0)).toBe(k.dso);
    const ids = k.elapsed.map((p) => p.id), months = await one(item("columns", ["revenue", "expenses", "netProfit"], "month")), pl = await monthlyProfit(t.accountant, ids), cf = await monthlyCashFlow(t.accountant, ids);
    expect(months.values).toEqual([pl.map((m) => m.revenue), pl.map((m) => m.expenses), pl.map((m) => m.net)]);
    expect((await one(item("columns", ["cashIn", "cashOut"], "month"))).values).toEqual([cf.map((m) => m.inflow), cf.map((m) => m.outflow)]);
    const depts = (await expenseByDepartment(t.accountant, fy, end)).filter((d) => !D(d.total).isZero()), bars = await one(item("bars", ["expenses"], "department"));
    expect(bars.values[0].map(String).sort()).toEqual(depts.map((d) => d.total).sort()); expect(bars.labels).toContain("No department");
  });
  it("every split of every figure adds back to its total", async () => {
    let checked = 0;
    for (const [key, f] of Object.entries(FIGURES)) if (!f.hidden && f.unit === "money") for (const by of f.by) {
      const r = await one(item("table", [key], by)), total = (await one(item("number", [key]))).values[0][0];
      if (isTime(by) && isBalance(key)) expect([key, by, r.values[0].at(-1), r.totals]).toEqual([key, by, total, [null]]);
      else expect([key, by, sum(r.values[0]).toFixed(2), r.totals?.[0]]).toEqual([key, by, total, total]);
      checked++;
    }
    expect(checked).toBeGreaterThan(120);
  });
  it("the smallest ones are put together, and nothing is lost", async () => {
    const all = await one(item("bars", ["expenses"], "account")), few = await one(item("bars", ["expenses"], "account", { top: 3 }));
    expect(all.labels.length).toBeGreaterThan(3); expect(few.labels).toHaveLength(4); expect(few.labels[3]).toBe(`Everything else (${all.labels.length - 3})`); expect(sum(few.values[0]).toFixed(2)).toBe(sum(all.values[0]).toFixed(2));
  });
  it("customers, ages and overdue amounts follow the open invoices", async () => {
    const open = sum((await openItems(t.accountant, "ar", end)).filter((x) => x.open.gt(0)).map((x) => x.open)).toFixed(2);
    expect((await one(item("number", ["owedToUs"]))).values[0][0]).toBe(open);
    const late = await one(item("bars", ["lateToUs"], "age")); expect(late.labels).not.toContain("Not due yet"); expect(D((await one(item("number", ["lateToUs"]))).values[0][0]!).gte(95000)).toBe(true);
    expect((await one(item("bars", ["sales"], "customer"))).labels.length).toBeGreaterThanOrEqual(2);
  });
  it("filters only figures that connect to the filter, and says so", async () => {
    const f = { filters: { departmentId: dept[1].id } }, exp = await one(item("number", ["expenses"]), f), cash = await one(item("number", ["cash"]), f), whole = await one(item("number", ["cash"]));
    const row = (await expenseByDepartment(t.accountant, fy, end)).find((d) => d.name === dept[1].name)!;
    expect(exp.values[0][0]).toBe(row.total); expect(exp.notes).toEqual([]); expect(cash.values).toEqual(whole.values); expect(cash.notes.join()).toContain("Whole company");
  });
  it("compares with the period before", async () => {
    const r = await one(item("number", ["revenue"], "none", { period: "month", compare: "before" })); expect(r.change).toBeTruthy(); expect(r.dates).toContain(end.slice(0, 4));
    const same = await one(item("number", ["revenue"], "none", { compare: "year" })); expect(same.change?.text).toBe("No earlier figures to compare");
  });
  it("says when there is no approved budget", async () => { expect((await one(item("number", ["budgetUsed"], "none", { period: "lastYear" }))).notes.join()).toContain("no approved budget"); });
  it("dates and quarters follow the fiscal year", () => {
    const r = (p: Parameters<typeof rangeOf>[0], by?: Split) => rangeOf(p, "2026-07-01", "2026-12-01", "2026-12-31", by);
    expect(r("quarter")).toEqual({ from: "2026-10-01", to: "2026-12-31" }); expect(r("last12")).toEqual({ from: "2026-01-01", to: "2026-12-31" }); expect(r("lastYear")).toEqual({ from: "2025-07-01", to: "2026-06-30" });
    expect(binsOf(r("ytd", "quarter"), "quarter", "2026-07-01").map((b) => b.label)).toEqual(["Jul–Sep 26", "Oct–Dec 26"]);
    expect(binsOf(rangeOf("last12", "2026-07-01", "2026-08-01", "2026-08-31", "quarter"), "quarter", "2026-07-01").map((b) => b.label)).toEqual(["Oct–Dec 25", "Jan–Mar 26", "Apr–Jun 26", "Jul–Aug 26"]);
    expect(binsOf(r("last12"), "month", "2026-07-01")).toHaveLength(12); expect(addMonths(start, 0)).toBe(start);
  });
});

describe("what connects", () => {
  it("refuses figures or splits that do not belong together", () => {
    const bad = (w: object) => () => board(w);
    expect(bad(item("bars", ["cash"], "customer"))).toThrow("cannot be split"); expect(bad(item("columns", ["revenue", "grossMargin"], "month"))).toThrow("cannot share"); expect(bad(item("table", ["cash", "owedToUs"], "month"))).toThrow("do not connect");
    expect(bad(item("bars", ["revenue", "expenses"], "department"))).toThrow("up to 1"); expect(bad(item("number", ["salesTotal"]))).toThrow("choose a figure"); expect(bad(item("number", ["constructor"]))).toThrow("choose a figure"); expect(bad({ ...item("number", ["revenue"]), chart: "toString" })).toThrow("choose how");
    expect(fits("columns", ["revenue"], "grossMargin")).toBe(false); expect(fits("columns", ["revenue"], "budgetExpenses")).toBe(true); expect(splitsFor("table", ["revenue", "budgetRevenue"])).not.toContain("location");
  });
  it("every worked-out figure can take each of its splits from the figures behind it", () => {
    for (const [k, f] of Object.entries(FIGURES)) { for (const by of f.by) for (const p of f.from ?? []) expect([k, p, FIGURES[p].by.includes(by)]).toEqual([k, p, true]); expect(f.by.every((b) => b in SPLITS)).toBe(true); }
    expect(usesBudget("budgetUsed")).toBe(true); expect(usesBudget("revenue")).toBe(false);
  });
  it("the ready-made overviews are valid and work", async () => {
    for (const r of Object.values(READY)) { expect(cleanBoard(r.def)).toEqual(r.def); const out = await runBoard(t.admin, r.def); expect(Object.keys(out)).toHaveLength(r.def.widgets.length); }
  });
});

describe("saved dashboards", () => {
  const def = () => board(item("number", ["revenue"]));
  it("are private until shared; administrators and accountants who see one can change it", async () => {
    const [u] = await t.db.insert(s.users).values({ companyId: t.company.id, name: "Second Accountant", email: "second@example.com", role: "accountant" }).returning(); await t.db.insert(s.userResponsibilities).values({ userId: u.id, code: "GL_SUPER" });
    const second = { ...t.accountant, userId: u.id }, id = await saveBoard(t.accountant, { name: "Mine", definition: def() });
    expect((await getBoard(t.accountant, id))?.name).toBe("Mine"); expect(await getBoard(t.admin, id)).toBeNull(); expect(await getBoard(second, id)).toBeNull();
    await expect(saveBoard(t.admin, { id, name: "Taken", definition: def() })).rejects.toThrow("not found"); await expect(deleteBoard(second, id)).rejects.toThrow("not found");
    await saveBoard(t.accountant, { id, name: "Mine", sharedWith: [u.id, t.approver.userId, 999999], definition: def() });
    expect((await getBoard(second, id))?.sharedWith).toEqual([u.id]); expect(await getBoard(t.admin, id)).toBeNull();
    await saveBoard(second, { id, name: "Better", everyone: true, definition: def() }); expect(await getBoard(t.accountant, id)).toMatchObject({ name: "Better", mine: true }); expect((await getBoard(t.admin, id))?.canDelete).toBe(true);
    await expect(deleteBoard(second, id)).rejects.toThrow("Only the person"); await expect(saveBoard(t.accountant, { name: "Better", definition: def() })).rejects.toThrow("already a dashboard");
    await deleteBoard(t.accountant, id); expect((await listBoards(t.accountant)).some((b) => b.id === id)).toBe(false);
    expect((await t.db.select().from(s.auditLog).where(eq(s.auditLog.entity, "dashboard"))).map((a) => a.action)).toEqual(expect.arrayContaining(["create", "update", "delete"]));
  });
  it("nobody but administrators and accountants can open, make or be given one", async () => {
    for (const c of [t.approver, t.taxFiler, { ...t.taxFiler, role: "viewer" as const }]) { await expect(listBoards(c)).rejects.toThrow("Only administrators and accountants"); await expect(runBoard(c, def())).rejects.toThrow("Only administrators"); await expect(saveBoard(c, { name: "No", definition: def() })).rejects.toThrow("Only administrators"); await expect(deleteBoard(c, 1)).rejects.toThrow("Only administrators"); }
    expect((await boardPeople(t.accountant)).map((p) => p.name).sort()).toEqual(["Areeba Admin", "Second Accountant"]);
    const every = ["GL_SUPER", "AR_MGR", "AP_MGR", "CM_SUPER", "TAX_MGR", "FA_MGR"];
    for (const path of ["/dashboards", "/dashboards/profit", "/dashboards/working-capital", "/dashboards/cash", "/dashboards/tax", "/dashboards/assets", "/dashboards/my", "/dashboards/my/3/edit"]) for (const role of ["admin", "accountant", "approver", "tax_filer", "viewer", undefined]) expect([path, role, canOpen(path, every, role)]).toEqual([path, role, role === "admin" || role === "accountant"]);
    expect(canOpen("/dashboards/my/3", ["AP_MGR"], "accountant")).toBe(false); expect(canOpen("/dashboards/ceo", every, "admin")).toBe(false);
  });
  it("refuses empty dashboards and unknown departments, and needs the ledger", async () => {
    await expect(saveBoard(t.accountant, { name: "Empty", definition: { widgets: [] } })).rejects.toThrow("at least one"); await expect(saveBoard(t.accountant, { name: "F", definition: { ...def(), filters: { departmentId: 999999 } } })).rejects.toThrow("department");
    await t.db.delete(s.userResponsibilities).where(and(eq(s.userResponsibilities.userId, t.admin.userId), eq(s.userResponsibilities.code, "GL_SUPER"))); await expect(runBoard(t.admin, def())).rejects.toThrow("responsibilities");
  });
});
