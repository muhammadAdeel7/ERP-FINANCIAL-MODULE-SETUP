/**
 * Seed a company with the asani.io starter configuration:
 *  - the 156-account chart (data/chart-of-accounts.csv) with tax tags and control accounts,
 *  - fiscal year FY2027 (1 Jul 2026 – 30 Jun 2027),
 *  - tax codes and withholding rates (ILLUSTRATIVE — confirm every rate with a chartered accountant),
 *  - optional demo users, segments, parties, items and bank accounts.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import type { DB } from "./client";
import * as s from "./schema";
import { createFiscalYear } from "@/domain/gl/periods";
import { hashPassword } from "@/domain/core/passwords";
import { DEFAULT_RESPONSIBILITIES } from "@/lib/responsibilities";
import { seedPayroll } from "@/domain/pay/people";

/**
 * Password given to the seeded users. Local development only: set SEED_DEMO_PASSWORD to override.
 * Production seeding refuses to run without SEED_DEMO_PASSWORD so no known password ships.
 */
const DEV_DEMO_PASSWORD = "Asani-Demo-2026";
function seedPassword() {
  const fromEnv = process.env.SEED_DEMO_PASSWORD;
  if (fromEnv) return fromEnv;
  if (process.env.NODE_ENV === "production" || process.env.DATABASE_URL) {
    throw new Error("Set SEED_DEMO_PASSWORD before seeding a shared or production database.");
  }
  return DEV_DEMO_PASSWORD;
}

type Tag = (typeof s.taxTag.enumValues)[number];
const TAGS: Record<string, Tag> = {
  "1200": "st_input", "1210": "pst_input", "1220": "pst_input", "1230": "st_refundable",
  "1240": "advance_tax", "1250": "advance_tax", "1260": "advance_tax", "1270": "income_tax_refundable", "1280": "deferred_tax",
  "2100": "st_output", "2110": "pst_output", "2120": "pst_output", "2130": "st_settlement", "2140": "further_tax", "2150": "st_withheld",
  "2160": "wht_payable", "2170": "wht_payable", "2180": "wht_payable", "2190": "income_tax_payable", "2200": "pst_reverse_charge",
  "2310": "payroll_statutory", "2320": "payroll_statutory", "2340": "payroll_statutory", "2350": "payroll_statutory", "2520": "deferred_tax",
  "8000": "income_tax_expense", "8010": "income_tax_expense", "8020": "income_tax_expense", "8030": "income_tax_expense", "8040": "income_tax_expense", "8050": "income_tax_expense",
};
const CONTROL: Record<string, string> = { "1100": "ar", "2010": "ap", "2040": "inv" };
const CLASS: Record<string, (typeof s.accountClass.enumValues)[number]> = {
  Asset: "asset", Liability: "liability", Equity: "equity", Revenue: "revenue", "Cost of Sales": "cost_of_sales",
  "Operating Expense": "operating_expense", "Other Income/Expense": "other", "Income Tax": "income_tax", System: "system",
};

/** Minimal RFC-4180 CSV parser (quoted fields, commas inside quotes). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cur = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cur); cur = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cur); cur = ""; if (row.some((x) => x !== "")) rows.push(row); row = [];
    } else cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows;
}

export function loadChartCsv(path = join(process.cwd(), "data", "chart-of-accounts.csv")) {
  const [header, ...rows] = parseCsv(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
  if (header[0] !== "Account No.") throw new Error("Unexpected chart-of-accounts CSV header");
  return rows.map(([code, name, cls, category, normal, tax, notes]) => ({ code, name, cls, category, normal, tax, notes }));
}

export async function seedCompany(db: DB, opts: { demo?: boolean; fiscalStartYear?: number } = {}) {
  return db.transaction(async (tx) => {
    const [co] = await tx.insert(s.companies).values({
      code: "DEMO", legalName: "asani.io Demo Trading (Pvt) Ltd", ntn: "1234567-8", strn: "3277876123456",
      provincialRegNo: "S1234567-8", province: "sindh", registrationType: "company",
    }).returning();
    const companyId = co.id;

    const passwordHash = await hashPassword(seedPassword());
    const users = await tx.insert(s.users).values([
      { companyId, name: "Areeba Admin", email: "admin@example.com", role: "admin", passwordHash },
      { companyId, name: "Sana Accountant", email: "accountant@example.com", role: "accountant", passwordHash },
      { companyId, name: "Bilal Approver", email: "approver@example.com", role: "approver", passwordHash },
      { companyId, name: "Tariq Tax", email: "tax@example.com", role: "tax_filer", passwordHash },
    ]).returning();
    await tx.insert(s.userResponsibilities).values(users.flatMap((u) => (DEFAULT_RESPONSIBILITIES[u.role] ?? []).map((code) => ({ userId: u.id, code }))));

    await tx.insert(s.locations).values([
      { companyId, code: "KHI", name: "Karachi head office", province: "sindh" },
      { companyId, code: "LHE", name: "Lahore branch", province: "punjab" },
    ]);
    await tx.insert(s.departments).values([
      { companyId, code: "HR", name: "Human Resources" },
      { companyId, code: "OPS", name: "Operations" },
      { companyId, code: "FIN", name: "Finance" },
      { companyId, code: "PROC", name: "Procurement" },
      { companyId, code: "IT", name: "Information Technology" },
    ]);

    const chart = loadChartCsv();
    const accs = await tx.insert(s.accounts).values(chart.map((a) => ({
      companyId, code: a.code, name: a.name, class: CLASS[a.cls], category: a.category,
      normalBalance: (a.normal === "Dr" ? "dr" : a.normal === "Cr" ? "cr" : "either") as "dr" | "cr" | "either",
      isTaxAccount: a.tax === "Yes", taxTag: TAGS[a.code] ?? null,
      isControl: !!CONTROL[a.code], controlModule: CONTROL[a.code] ?? null, notes: a.notes || null,
    }))).returning();
    const acc = (code: string) => {
      const a = accs.find((x) => x.code === code);
      if (!a) throw new Error(`Seed: account ${code} missing`);
      return a.id;
    };

    await seedPayroll(tx, companyId);
    await createFiscalYear(tx, companyId, opts.fiscalStartYear ?? 2026, 7);

    // ── Tax codes (illustrative rates from the Dec-2026 research report — VERIFY before production) ──
    const from = "2026-07-01";
    const tc = (code: string, name: string, jurisdiction: (typeof s.jurisdiction.enumValues)[number], taxType: (typeof s.taxType.enumValues)[number],
      appliesTo: "goods" | "service", taxCategory: (typeof s.taxCategory.enumValues)[number], rate: string, inputCreditable: boolean,
      out: string | null, inp: string | null, legalRef: string) => ({
      companyId, code, name, jurisdiction, taxType, appliesTo, taxCategory, rate, inputCreditable,
      outputAccountId: out ? acc(out) : null, inputAccountId: inp ? acc(inp) : null, effectiveFrom: from, legalRef,
    });
    await tx.insert(s.taxCodes).values([
      tc("ST_STD", "Sales tax, standard rate", "FBR", "sales_tax", "goods", "standard", "18", true, "2100", "1200", "Sales Tax Act 1990 s.3(1)"),
      tc("ST_RETAIL", "Sales tax on retail price (Third Schedule)", "FBR", "sales_tax", "goods", "retail_price", "18", true, "2100", "1200", "Sales Tax Act 1990 s.3(2)(a), Third Schedule"),
      tc("ST_RED_10", "Sales tax, reduced rate 10%", "FBR", "sales_tax", "goods", "reduced", "10", true, "2100", "1200", "Eighth Schedule [verify item list]"),
      tc("ST_ZERO", "Zero-rated supply", "FBR", "sales_tax", "goods", "zero_rated", "0", true, "2100", "1200", "Fifth Schedule (exports)"),
      tc("ST_EXEMPT", "Exempt supply", "FBR", "sales_tax", "goods", "exempt", "0", false, "2100", "1200", "Sixth Schedule"),
      tc("ST_FURTHER", "Further tax (unregistered / inactive buyer)", "FBR", "further_tax", "goods", "standard", "4", false, "2140", "1200", "Sales Tax Act 1990 s.3(1A)"),
      tc("SRB_STD", "Sindh sales tax on services, standard", "SRB", "services_tax", "service", "standard", "15", true, "2110", "1210", "Sindh Sales Tax on Services Act 2011"),
      tc("SRB_RED_8", "Sindh services, reduced rate 8%", "SRB", "services_tax", "service", "reduced", "8", false, "2110", "1210", "SST Act Second Schedule reduced rate [verify]; input restricted to standard rate"),
      tc("SRB_EXEMPT", "Sindh services, exempt", "SRB", "services_tax", "service", "exempt", "0", false, "2110", "1210", "SST Act exemptions"),
      tc("PRA_STD", "Punjab sales tax on services, standard", "PRA", "services_tax", "service", "standard", "16", true, "2120", "1220", "Punjab Sales Tax on Services Act 2012"),
      tc("KPRA_STD", "KP sales tax on services, standard", "KPRA", "services_tax", "service", "standard", "15", true, "2120", "1220", "KP Finance Act [verify]"),
      tc("BRA_STD", "Balochistan sales tax on services, standard", "BRA", "services_tax", "service", "standard", "15", true, "2120", "1220", "Balochistan STS Act [verify]"),
      tc("ICT_STD", "Islamabad sales tax on services, standard", "ICT", "services_tax", "service", "standard", "15", true, "2120", "1220", "ICT (Tax on Services) Ordinance 2001 [verify]"),
    ]);

    // ── Withholding categories and rates (ATL / non-ATL). ILLUSTRATIVE — verify Finance Act 2026 rates. ──
    const cats = await tx.insert(s.whtCategories).values([
      { companyId, code: "WHT_GOODS", name: "Supply of goods", section: "153(1)(a)", taxType: "income_tax_wht", base: "excl_sales_tax", payableAccountId: acc("2160") },
      { companyId, code: "WHT_SERVICES", name: "Services (general)", section: "153(1)(b)", taxType: "income_tax_wht", base: "excl_sales_tax", payableAccountId: acc("2160") },
      { companyId, code: "WHT_CONTRACTS", name: "Execution of contracts", section: "153(1)(c)", taxType: "income_tax_wht", base: "excl_sales_tax", payableAccountId: acc("2160") },
      { companyId, code: "WHT_RENT", name: "Rent of immovable property", section: "155", taxType: "income_tax_wht", base: "excl_sales_tax", payableAccountId: acc("2180") },
      { companyId, code: "WHT_PROF", name: "Professional fees", section: "153(1)(b)", taxType: "income_tax_wht", base: "excl_sales_tax", payableAccountId: acc("2180") },
      { companyId, code: "ST_WH_11S", name: "Sales tax withheld (Eleventh Schedule)", section: "ST Rules / Eleventh Schedule", taxType: "st_withholding", base: "excl_sales_tax", payableAccountId: acc("2150") },
    ]).returning();
    const cat = (code: string) => cats.find((c) => c.code === code)!.id;
    const r = (code: string, payeeType: "company" | "aop" | "individual", atl: string, nonAtl: string) =>
      ({ categoryId: cat(code), payeeType, rateAtl: atl, rateNonAtl: nonAtl, effectiveFrom: from, legalRef: "Illustrative [verify final Act rates]" });
    await tx.insert(s.whtRates).values([
      r("WHT_GOODS", "company", "5", "10"), r("WHT_GOODS", "aop", "5.5", "11"), r("WHT_GOODS", "individual", "5.5", "11"),
      r("WHT_SERVICES", "company", "10", "20"), r("WHT_SERVICES", "aop", "11", "22"), r("WHT_SERVICES", "individual", "11", "22"),
      r("WHT_CONTRACTS", "company", "7.5", "15"), r("WHT_CONTRACTS", "aop", "8", "16"), r("WHT_CONTRACTS", "individual", "8", "16"),
      r("WHT_RENT", "company", "15", "30"), r("WHT_RENT", "aop", "10", "20"), r("WHT_RENT", "individual", "10", "20"),
      r("WHT_PROF", "company", "10", "20"), r("WHT_PROF", "aop", "11", "22"), r("WHT_PROF", "individual", "11", "22"),
      r("ST_WH_11S", "company", "5", "5"), r("ST_WH_11S", "aop", "5", "5"), r("ST_WH_11S", "individual", "5", "5"),
    ]);

    await tx.insert(s.bankAccounts).values([
      { companyId, name: "Meezan Bank — Current (PKR)", bankName: "Meezan Bank", iban: "PK36MEZN0001234567890123", glAccountId: acc("1030") },
      { companyId, name: "Petty cash — Karachi", glAccountId: acc("1020") },
      { companyId, name: "Cash in hand — Karachi", glAccountId: acc("1010") },
    ]);

    // ── Asset categories. Book lives are policy choices; tax rates follow the Income Tax Ordinance 2001
    //    Third Schedule as commonly applied [verify with your tax adviser]. Land and CWIP are not depreciated. ──
    const ac = (code: string, name: string, asset: string, accum: string | null, method: "straight_line" | "reducing_balance" | "none",
      lifeMonths: number | null, rbRate: string | null, taxRate: string | null, expense = "6400") => ({
      companyId, code, name, assetAccountId: acc(asset), accumAccountId: accum ? acc(accum) : null,
      expenseAccountId: method === "none" ? null : acc(expense), method, lifeMonths, rbRate, taxRate });
    await tx.insert(s.assetCategories).values([
      ac("LAND", "Land", "1500", null, "none", null, null, null),
      ac("BUILDING", "Buildings", "1510", "1600", "straight_line", 240, null, "10"),
      ac("PLANT", "Plant and machinery", "1520", "1610", "straight_line", 120, null, "15"),
      ac("FURNITURE", "Furniture and fixtures", "1530", "1620", "straight_line", 60, null, "15"),
      ac("OFFICE", "Office equipment", "1540", "1630", "straight_line", 60, null, "15"),
      ac("IT", "Computers and IT equipment", "1550", "1640", "straight_line", 36, null, "30"),
      ac("VEHICLE", "Vehicles", "1560", "1650", "reducing_balance", null, "20", "15"),
      ac("CWIP", "Capital work in progress", "1570", null, "none", null, null, null),
      ac("SOFTWARE", "Software and intangibles", "1580", "1660", "straight_line", 60, null, "25", "6410"),
    ]);

    if (opts.demo !== false) {
      const p = (code: string, legalName: string, extra: Partial<typeof s.parties.$inferInsert>) =>
        ({ companyId, code, legalName, registrationType: "company" as const, province: "sindh" as const, atlCheckedOn: "2026-12-01", ...extra });
      await tx.insert(s.parties).values([
        p("C001", "Karachi Traders (Pvt) Ltd", { isCustomer: true, ntn: "7654321-0", strn: "3277876111111", isSalesTaxRegistered: true, provincialAuthority: "SRB", provincialRegNo: "S7654321-0", atlStatus: "active", creditLimit: "5000000.00" }),
        p("C002", "Ali Hassan", { isCustomer: true, registrationType: "individual", cnic: "42101-1234567-1", atlStatus: "unknown", atlCheckedOn: null }),
        p("C003", "Lahore Retail Mart", { isCustomer: true, province: "punjab", ntn: "1112223-4", strn: "3277876222222", isSalesTaxRegistered: true, provincialAuthority: "PRA", provincialRegNo: "P1112223-4", atlStatus: "active" }),
        p("V001", "Sindh Logistics Services (Pvt) Ltd", { isVendor: true, ntn: "2223334-5", provincialAuthority: "SRB", provincialRegNo: "S2223334-5", atlStatus: "active", defaultWhtCategoryId: cat("WHT_SERVICES") }),
        p("V002", "Metro Industrial Supplies", { isVendor: true, ntn: "3334445-6", strn: "3277876333333", isSalesTaxRegistered: true, atlStatus: "active", defaultWhtCategoryId: cat("WHT_GOODS") }),
        p("V003", "Cloudsoft Inc. (USA)", { isVendor: true, province: "foreign", isNonResident: true, atlStatus: "unknown", atlCheckedOn: null }),
        p("V004", "Quick Traders", { isVendor: true, registrationType: "aop", ntn: "4445556-7", strn: "3277876444444", isSalesTaxRegistered: true, atlStatus: "inactive", defaultWhtCategoryId: cat("WHT_GOODS") }),
        p("V005", "Rashid Properties", { isVendor: true, registrationType: "individual", cnic: "42201-7654321-3", atlStatus: "active", defaultWhtCategoryId: cat("WHT_RENT") }),
      ]);
      await tx.insert(s.items).values([
        { companyId, code: "PUMP-01", name: "Industrial water pump", kind: "goods", hsCode: "8413.7010", uom: "Numbers, pieces, units", taxCategory: "standard", revenueAccountId: acc("4000"), expenseAccountId: acc("5010"), defaultPrice: "100000.00" },
        { companyId, code: "BATT-01", name: "Car battery 12V (Third Schedule)", kind: "goods", hsCode: "8507.1000", uom: "Numbers, pieces, units", taxCategory: "retail_price", retailPrice: "25000.00", revenueAccountId: acc("4000"), expenseAccountId: acc("5010"), defaultPrice: "20000.00" },
        { companyId, code: "SRV-IT", name: "IT consulting services", kind: "service", uom: "Hours", taxCategory: "standard", revenueAccountId: acc("4010"), expenseAccountId: acc("6260"), defaultPrice: "10000.00" },
        { companyId, code: "SRV-LOG", name: "Freight and logistics", kind: "service", uom: "Job", taxCategory: "standard", revenueAccountId: acc("4010"), expenseAccountId: acc("5040") },
        { companyId, code: "SRV-CLN", name: "Cleaning services (reduced rate)", kind: "service", uom: "Month", taxCategory: "reduced", revenueAccountId: acc("4010"), expenseAccountId: acc("6130") },
        { companyId, code: "LAPTOP", name: "Laptop computer", kind: "goods", hsCode: "8471.3010", uom: "Numbers, pieces, units", taxCategory: "standard", expenseAccountId: acc("1550") },
      ]);
    }
    const [company] = await tx.select().from(s.companies).where(eq(s.companies.id, companyId));
    return { company, users };
  });
}
