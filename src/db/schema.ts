/**
 * asani.io ERP — database schema.
 *
 * Conventions
 *  - Every business table carries company_id (multi-tenant, one row-set per legal entity).
 *  - Money is NUMERIC(18,2); rates are NUMERIC(9,4) percent values (18 = 18%). Never floats.
 *  - Posted accounting data is immutable. Integrity triggers in drizzle/0001_integrity.sql
 *    block edits/deletes of posted journals and of the audit log at the database level.
 *  - Every tax figure is stored as its own row (document_tax_lines / withholding_entries)
 *    with the rate and rule version used, so history is never recomputed from today's rates.
 */
import {
  pgTable, serial, integer, text, varchar, boolean, date, timestamp, numeric, jsonb,
  uniqueIndex, index, pgEnum, type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import type { BoardDef } from "../lib/board-fields";

const money = (name: string) => numeric(name, { precision: 18, scale: 2 });
const rate = (name: string) => numeric(name, { precision: 9, scale: 4 });
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

// ───────────────────────────── Enums ─────────────────────────────
export const accountClass = pgEnum("account_class", [
  "asset", "liability", "equity", "revenue", "cost_of_sales", "operating_expense", "other", "income_tax", "system",
]);
export const normalBalance = pgEnum("normal_balance", ["dr", "cr", "either"]);
/** Tax-type tag on GL accounts (PDF §10.3 / §21 rule 5): returns are built by tag, never by account number. */
export const taxTag = pgEnum("tax_tag", [
  "st_output", "st_input", "st_refundable", "st_settlement", "further_tax", "st_withheld",
  "pst_output", "pst_input", "pst_reverse_charge",
  "wht_payable", "advance_tax", "income_tax_payable", "income_tax_refundable", "deferred_tax",
  "income_tax_expense", "payroll_statutory",
]);
export const userRole = pgEnum("user_role", ["admin", "accountant", "approver", "tax_filer", "viewer"]);
export const periodStatus = pgEnum("period_status", ["open", "closed"]);
export const taxPeriodStatus = pgEnum("tax_period_status", ["open", "in_preparation", "filed", "locked"]);
export const jurisdiction = pgEnum("jurisdiction", ["FBR", "SRB", "PRA", "KPRA", "BRA", "ICT"]);
export const province = pgEnum("province", ["sindh", "punjab", "kp", "balochistan", "ict", "gb", "ajk", "foreign"]);
export const journalStatus = pgEnum("journal_status", ["draft", "pending_approval", "approved", "posted", "reversed"]);
export const journalSource = pgEnum("journal_source", ["manual", "opening", "ar", "ap", "cash", "tax", "reversal", "fa", "schedule", "expense", "credit", "close", "fx", "po", "stock", "payroll", "alloc", "jv", "hub", "revenue"]);
export const registrationType = pgEnum("registration_type", ["company", "aop", "individual"]);
export const atlStatus = pgEnum("atl_status", ["active", "inactive", "unknown"]);
export const supplyKind = pgEnum("supply_kind", ["goods", "service"]);
/** How an item is taxed (PDF §12.2 decision 2). */
export const taxCategory = pgEnum("tax_category", [
  "standard", "reduced", "zero_rated", "exempt", "retail_price", "special_procedure",
]);
export const taxType = pgEnum("tax_type", [
  "sales_tax", "further_tax", "extra_tax", "fed", "services_tax", "st_withholding", "income_tax_wht", "advance_tax",
]);
export const docStatus = pgEnum("doc_status", ["draft", "posted", "cancelled"]);
export const arDocType = pgEnum("ar_doc_type", ["invoice", "credit_note", "debit_note"]);
export const apDocType = pgEnum("ap_doc_type", ["bill", "debit_note", "credit_note"]);
export const saleTxnType = pgEnum("sale_txn_type", ["sale", "exempt", "advance", "export"]);
/** Real-time e-invoice lifecycle (PDF §14.1). Accepted invoices are never edited; corrections are credit/debit notes. */
export const einvoiceStatus = pgEnum("einvoice_status", [
  "not_required", "pending", "validated", "submitted", "accepted", "rejected", "cancelled",
]);
export const paymentStatus = pgEnum("payment_status", ["draft", "pending_approval", "approved", "posted", "cancelled"]);
export const whtDirection = pgEnum("wht_direction", ["deducted_by_us", "deducted_from_us"]);
export const whtBase = pgEnum("wht_base", ["excl_sales_tax", "incl_sales_tax", "sales_tax_amount"]);
export const deprMethod = pgEnum("depr_method", ["straight_line", "reducing_balance", "none", "double_declining", "sum_of_years", "units"]);
export const assetStatus = pgEnum("asset_status", ["active", "fully_depreciated", "retired"]);
export const stmtLineStatus = pgEnum("stmt_line_status", ["unreconciled", "reconciled"]);

// ─────────────────────── Tenancy, users, segments ───────────────────────
export const companies = pgTable("companies", {
  id: serial("id").primaryKey(),
  code: varchar("code", { length: 20 }).notNull().unique(),
  legalName: text("legal_name").notNull(),
  ntn: varchar("ntn", { length: 20 }),
  strn: varchar("strn", { length: 20 }),
  provincialRegNo: varchar("provincial_reg_no", { length: 30 }),
  province: province("province").notNull().default("sindh"),
  registrationType: registrationType("registration_type").notNull().default("company"),
  baseCurrency: varchar("base_currency", { length: 3 }).notNull().default("PKR"),
  /** 7 = fiscal year starts 1 July (Pakistan default); 1 = calendar year. */
  fiscalYearStartMonth: integer("fiscal_year_start_month").notNull().default(7),
  /** Whether this company is a prescribed withholding agent for sales tax (Eleventh Schedule). */
  isStWithholdingAgent: boolean("is_st_withholding_agent").notNull().default(true),
  /** PDF §32 item 5: invoices post to the GL immediately with a visible e-invoice status. */
  postBeforeEinvoiceAcceptance: boolean("post_before_einvoice_acceptance").notNull().default(true),
  createdAt: createdAt(),
});

export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  name: text("name").notNull(),
  email: text("email").notNull(),
  role: userRole("role").notNull(),
  isActive: boolean("is_active").notNull().default(true),
  /** scrypt hash ("scrypt$N$salt$hash"); null = cannot sign in until an administrator sets a password. */
  passwordHash: text("password_hash"),
  failedAttempts: integer("failed_attempts").notNull().default(0),
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
  lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
  /** Set when an administrator issues a temporary password: the user must choose their own at next sign-in. */
  mustChangePassword: boolean("must_change_password").notNull().default(false),
  /** Administrator policy: this user may not use the system until two-factor sign-in is set up. */
  mfaRequired: boolean("mfa_required").notNull().default(false),
  /** Authenticator-app (TOTP) secret, AES-256-GCM encrypted. Pending = scanned but not yet confirmed. */
  totpSecret: text("totp_secret"),
  totpPendingSecret: text("totp_pending_secret"),
  totpEnabledAt: timestamp("totp_enabled_at", { withTimezone: true }),
  /** Last accepted 30-second step, so a code cannot be replayed. */
  totpLastStep: integer("totp_last_step"),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("users_email").on(t.email)]);

/** One-time recovery codes for two-factor sign-in (only a SHA-256 of each is stored). */
export const mfaRecoveryCodes = pgTable("mfa_recovery_codes", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  codeHash: varchar("code_hash", { length: 64 }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [index("mfa_recovery_user").on(t.userId)]);

/** Password accepted, second factor still to come. Cookie holds a random token; only its SHA-256 is stored. */
export const loginChallenges = pgTable("login_challenges", {
  id: varchar("id", { length: 64 }).primaryKey(),
  userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  attempts: integer("attempts").notNull().default(0),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: createdAt(),
});

/** Server-side sessions. The cookie holds a random token; only its SHA-256 is stored. */
export const sessions = pgTable("sessions", {
  id: varchar("id", { length: 64 }).primaryKey(),
  userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: createdAt(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  userAgent: text("user_agent"),
});

/** Oracle EBS-style responsibilities assigned to a user (navigation menus); permissions still come from the role. */
export const userResponsibilities = pgTable("user_responsibilities", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  code: varchar("code", { length: 20 }).notNull(),
}, (t) => [uniqueIndex("user_resp_unique").on(t.userId, t.code)]);

export const locations = pgTable("locations", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  code: varchar("code", { length: 10 }).notNull(),
  name: text("name").notNull(),
  province: province("province").notNull(),
  isActive: boolean("is_active").notNull().default(true),
}, (t) => [uniqueIndex("locations_company_code").on(t.companyId, t.code)]);

export const departments = pgTable("departments", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  code: varchar("code", { length: 10 }).notNull(),
  name: text("name").notNull(),
  isActive: boolean("is_active").notNull().default(true),
  /** A cost centre answers for its costs; a profit centre for its income too. */
  kind: varchar("kind", { length: 8 }).notNull().default("cost"), // cost | profit
  parentId: integer("parent_id").references((): AnyPgColumn => departments.id),
}, (t) => [uniqueIndex("departments_company_code").on(t.companyId, t.code)]);

// ───────────────────────────── General Ledger ─────────────────────────────
export const accounts = pgTable("accounts", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  code: varchar("code", { length: 10 }).notNull(),
  name: text("name").notNull(),
  class: accountClass("class").notNull(),
  category: text("category").notNull(),
  normalBalance: normalBalance("normal_balance").notNull(),
  isTaxAccount: boolean("is_tax_account").notNull().default(false),
  taxTag: taxTag("tax_tag"),
  /** Control accounts (AR 1100, AP 2010, GRNI 2040) only accept postings from their subledger. */
  isControl: boolean("is_control").notNull().default(false),
  controlModule: varchar("control_module", { length: 10 }),
  isActive: boolean("is_active").notNull().default(true),
  /** For break-even: does this cost move with sales? Blank = cost of sales does, operating expenses do not. */
  costBehaviour: varchar("cost_behaviour", { length: 8 }), // variable | fixed
  notes: text("notes"),
}, (t) => [uniqueIndex("accounts_company_code").on(t.companyId, t.code)]);

export const fiscalYears = pgTable("fiscal_years", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  code: varchar("code", { length: 10 }).notNull(), // FY2027
  startDate: date("start_date").notNull(),
  endDate: date("end_date").notNull(),
  /** Pakistani tax year = calendar year in which the fiscal year ends (TY2027 = Jul 2026–Jun 2027). */
  taxYear: integer("tax_year").notNull(),
  isClosed: boolean("is_closed").notNull().default(false),
}, (t) => [uniqueIndex("fiscal_years_company_code").on(t.companyId, t.code)]);

export const periods = pgTable("periods", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  fiscalYearId: integer("fiscal_year_id").notNull().references(() => fiscalYears.id),
  code: varchar("code", { length: 7 }).notNull(), // 2026-07
  name: text("name").notNull(), // Jul 2026
  startDate: date("start_date").notNull(),
  endDate: date("end_date").notNull(),
  status: periodStatus("status").notNull().default("open"),
}, (t) => [uniqueIndex("periods_company_code").on(t.companyId, t.code)]);

/** Monthly sales-tax period per jurisdiction: open → in_preparation → filed → locked (PDF §12.3). */
export const taxPeriods = pgTable("tax_periods", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  periodId: integer("period_id").notNull().references(() => periods.id),
  jurisdiction: jurisdiction("jurisdiction").notNull(),
  status: taxPeriodStatus("status").notNull().default("open"),
  cprNo: varchar("cpr_no", { length: 40 }), // payment challan reference
  filedAt: timestamp("filed_at", { withTimezone: true }),
  filedBy: integer("filed_by").references(() => users.id),
}, (t) => [uniqueIndex("tax_periods_unique").on(t.companyId, t.periodId, t.jurisdiction)]);

export const journals = pgTable("journals", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  number: varchar("number", { length: 30 }).notNull(),
  journalDate: date("journal_date").notNull(),
  periodId: integer("period_id").notNull().references(() => periods.id),
  source: journalSource("source").notNull(),
  /** Source reference (PDF §10.3): lets an auditor jump from a ledger line to the document. */
  sourceDocType: varchar("source_doc_type", { length: 30 }),
  sourceDocId: integer("source_doc_id"),
  sourceDocNo: varchar("source_doc_no", { length: 40 }),
  description: text("description").notNull(),
  status: journalStatus("status").notNull().default("draft"),
  /** Reversing journal: an auto-reversal date (accruals). */
  autoReverseOn: date("auto_reverse_on"),
  reversalOfId: integer("reversal_of_id").references((): AnyPgColumn => journals.id),
  reversedById: integer("reversed_by_id").references((): AnyPgColumn => journals.id),
  createdBy: integer("created_by").notNull().references(() => users.id),
  approvedBy: integer("approved_by").references(() => users.id),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  postedBy: integer("posted_by").references(() => users.id),
  postedAt: timestamp("posted_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("journals_company_number").on(t.companyId, t.number),
  index("journals_period").on(t.companyId, t.periodId, t.status),
  index("journals_source").on(t.companyId, t.sourceDocType, t.sourceDocId),
]);

export const journalLines = pgTable("journal_lines", {
  id: serial("id").primaryKey(),
  journalId: integer("journal_id").notNull().references(() => journals.id),
  lineNo: integer("line_no").notNull(),
  accountId: integer("account_id").notNull().references(() => accounts.id),
  locationId: integer("location_id").references(() => locations.id),
  departmentId: integer("department_id").references(() => departments.id),
  projectId: integer("project_id").references((): AnyPgColumn => projects.id),
  debit: money("debit").notNull().default("0"),
  credit: money("credit").notNull().default("0"),
  description: text("description"),
  partyId: integer("party_id").references((): AnyPgColumn => parties.id),
  taxType: taxType("tax_type"),
  jurisdiction: jurisdiction("jurisdiction"),
}, (t) => [index("journal_lines_journal").on(t.journalId), index("journal_lines_account").on(t.accountId), index("journal_lines_project").on(t.projectId)]);

/** Recurring journal: a template that becomes a journal (sent for approval) every month, quarter or year. */
export const recurringJournals = pgTable("recurring_journals", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  name: text("name").notNull(),
  description: text("description").notNull(),
  /** monthly | quarterly | yearly */
  frequency: varchar("frequency", { length: 12 }).notNull(),
  nextRunOn: date("next_run_on").notNull(),
  endOn: date("end_on"),
  lines: jsonb("lines").notNull().$type<{ accountId: number; debit: string; credit: string; description: string | null; locationId: number | null; departmentId: number | null; projectId?: number | null }[]>(),
  isActive: boolean("is_active").notNull().default(true),
  lastRunOn: date("last_run_on"),
  runs: integer("runs").notNull().default(0),
  lastError: text("last_error"),
  createdBy: integer("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [index("recurring_journals_due").on(t.companyId, t.isActive, t.nextRunOn)]);

/** Gap-free document numbering per company and series. */
export const sequences = pgTable("sequences", {
  companyId: integer("company_id").notNull().references(() => companies.id),
  key: varchar("key", { length: 30 }).notNull(),
  prefix: varchar("prefix", { length: 10 }).notNull(),
  nextValue: integer("next_value").notNull().default(1),
}, (t) => [uniqueIndex("sequences_pk").on(t.companyId, t.key)]);

/** Append-only audit trail (PDF §15): who, what, when, old and new values. */
export const auditLog = pgTable("audit_log", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  userId: integer("user_id").references(() => users.id),
  entity: varchar("entity", { length: 40 }).notNull(),
  entityId: integer("entity_id"),
  action: varchar("action", { length: 40 }).notNull(),
  oldValues: jsonb("old_values"),
  newValues: jsonb("new_values"),
  reason: text("reason"),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("audit_entity").on(t.companyId, t.entity, t.entityId)]);

// ───────────────────────── Parties and items ─────────────────────────
export const parties = pgTable("parties", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  code: varchar("code", { length: 20 }).notNull(),
  legalName: text("legal_name").notNull(),
  isCustomer: boolean("is_customer").notNull().default(false),
  isVendor: boolean("is_vendor").notNull().default(false),
  registrationType: registrationType("registration_type").notNull(),
  ntn: varchar("ntn", { length: 20 }),
  strn: varchar("strn", { length: 20 }),
  cnic: varchar("cnic", { length: 15 }),
  /** Provincial services-tax registration (SRB / PRA / KPRA / BRA / ICT). */
  provincialAuthority: jurisdiction("provincial_authority"),
  provincialRegNo: varchar("provincial_reg_no", { length: 30 }),
  province: province("province").notNull(),
  isSalesTaxRegistered: boolean("is_sales_tax_registered").notNull().default(false),
  /** Active Taxpayer List status and when it was last checked — WHT rates depend on it. */
  atlStatus: atlStatus("atl_status").notNull().default("unknown"),
  atlCheckedOn: date("atl_checked_on"),
  isNonResident: boolean("is_non_resident").notNull().default(false),
  /** Flag for suppliers on FBR's register of fake/simulated invoice issuers: input tax is blocked. */
  onSimulatedInvoiceRegister: boolean("on_simulated_invoice_register").notNull().default(false),
  defaultWhtCategoryId: integer("default_wht_category_id").references((): AnyPgColumn => whtCategories.id),
  creditLimit: money("credit_limit"),
  paymentTermsDays: integer("payment_terms_days").notNull().default(30),
  /** Credit control: no new invoices are posted for a customer on hold; no payments are prepared for a supplier on hold. */
  onHold: boolean("on_hold").notNull().default(false),
  holdReason: text("hold_reason"),
  email: text("email"),
  phone: text("phone"),
  address: text("address"),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("parties_company_code").on(t.companyId, t.code)]);

export const items = pgTable("items", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  code: varchar("code", { length: 30 }).notNull(),
  name: text("name").notNull(),
  kind: supplyKind("kind").notNull(),
  hsCode: varchar("hs_code", { length: 15 }),
  uom: varchar("uom", { length: 40 }).notNull().default("Numbers, pieces, units"),
  taxCategory: taxCategory("tax_category").notNull().default("standard"),
  /** For reduced-rate / special items: the exact tax code to use instead of the standard one. */
  taxCodeOverride: varchar("tax_code_override", { length: 30 }),
  /** Printed retail price for Third Schedule goods: sales tax is levied on this, not on the sale price. */
  retailPrice: money("retail_price"),
  exemptionRef: text("exemption_ref"),
  revenueAccountId: integer("revenue_account_id").references(() => accounts.id),
  expenseAccountId: integer("expense_account_id").references(() => accounts.id),
  defaultPrice: money("default_price"),
  /** Counted and valued in stock. Purchases go to the stock account and are charged to cost of sales when sold. */
  stocked: boolean("stocked").notNull().default(false),
  inventoryAccountId: integer("inventory_account_id").references(() => accounts.id),
  cogsAccountId: integer("cogs_account_id").references(() => accounts.id),
  costing: varchar("costing", { length: 10 }).notNull().default("average"), // average | fifo
  reorderLevel: numeric("reorder_level", { precision: 18, scale: 4 }),
  isActive: boolean("is_active").notNull().default(true),
}, (t) => [uniqueIndex("items_company_code").on(t.companyId, t.code)]);

// ───────────────────────── Tax and Compliance Engine ─────────────────────────
/** Versioned, effective-dated tax code master (PDF §12.1). */
export const taxCodes = pgTable("tax_codes", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  code: varchar("code", { length: 30 }).notNull(),
  version: integer("version").notNull().default(1),
  name: text("name").notNull(),
  jurisdiction: jurisdiction("jurisdiction").notNull(),
  taxType: taxType("tax_type").notNull(),
  appliesTo: supplyKind("applies_to").notNull(),
  taxCategory: taxCategory("tax_category").notNull(),
  rate: rate("rate").notNull(),
  /** Whether the buyer may claim this tax as input (e.g. reduced-rate SST is not creditable). */
  inputCreditable: boolean("input_creditable").notNull().default(true),
  outputAccountId: integer("output_account_id").references(() => accounts.id),
  inputAccountId: integer("input_account_id").references(() => accounts.id),
  effectiveFrom: date("effective_from").notNull(),
  effectiveTo: date("effective_to"),
  legalRef: text("legal_ref"),
  isActive: boolean("is_active").notNull().default(true),
}, (t) => [uniqueIndex("tax_codes_version").on(t.companyId, t.code, t.version)]);

/** Withholding categories (supply of goods, services, rent, professional fees …). Not one GL account each (PDF §21 rule 4). */
export const whtCategories = pgTable("wht_categories", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  code: varchar("code", { length: 30 }).notNull(),
  name: text("name").notNull(),
  section: varchar("section", { length: 40 }).notNull(), // e.g. "153(1)(a)"
  /** income_tax_wht → Income Tax Ordinance; st_withholding → Sales Tax Act Eleventh Schedule. */
  taxType: taxType("tax_type").notNull(),
  base: whtBase("base").notNull().default("excl_sales_tax"),
  payableAccountId: integer("payable_account_id").notNull().references(() => accounts.id),
  isActive: boolean("is_active").notNull().default(true),
}, (t) => [uniqueIndex("wht_categories_company_code").on(t.companyId, t.code)]);

/** Effective-dated WHT rates by payee type, ATL vs non-ATL. */
export const whtRates = pgTable("wht_rates", {
  id: serial("id").primaryKey(),
  categoryId: integer("category_id").notNull().references(() => whtCategories.id),
  payeeType: registrationType("payee_type").notNull(),
  rateAtl: rate("rate_atl").notNull(),
  rateNonAtl: rate("rate_non_atl").notNull(),
  effectiveFrom: date("effective_from").notNull(),
  effectiveTo: date("effective_to"),
  legalRef: text("legal_ref"),
});

// ───────────────────────────── Accounts Receivable ─────────────────────────────
export const arInvoices = pgTable("ar_invoices", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  number: varchar("number", { length: 30 }).notNull(),
  docType: arDocType("doc_type").notNull().default("invoice"),
  txnType: saleTxnType("txn_type").notNull().default("sale"),
  customerId: integer("customer_id").notNull().references(() => parties.id),
  invoiceDate: date("invoice_date").notNull(),
  dueDate: date("due_date").notNull(),
  locationId: integer("location_id").references(() => locations.id),
  departmentId: integer("department_id").references(() => departments.id),
  projectId: integer("project_id").references((): AnyPgColumn => projects.id),
  /** Province where services are provided — decides the provincial authority. */
  placeOfSupply: province("place_of_supply").notNull(),
  originalInvoiceId: integer("original_invoice_id").references((): AnyPgColumn => arInvoices.id),
  reference: text("reference"),
  notes: text("notes"),
  status: docStatus("status").notNull().default("draft"),
  subtotal: money("subtotal").notNull().default("0"),
  taxTotal: money("tax_total").notNull().default("0"),
  total: money("total").notNull().default("0"),
  amountPaid: money("amount_paid").notNull().default("0"),
  /** Manual tax: amounts typed over the engine's, keyed "lineNo:taxCode". Empty = automatic. */
  taxOverrides: jsonb("tax_overrides").$type<Record<string, string>>(),
  taxOverrideReason: text("tax_override_reason"),
  /** False when a note changes only the price, or the supply is an advance: stock is not touched. */
  goodsMoved: boolean("goods_moved").notNull().default(true),
  /** Snapshot of the buyer's registration at invoice time (FBR payload + audit). */
  buyerSnapshot: jsonb("buyer_snapshot"),
  einvoiceStatus: einvoiceStatus("einvoice_status").notNull().default("pending"),
  fbrInvoiceNo: varchar("fbr_invoice_no", { length: 60 }),
  qrPayload: text("qr_payload"),
  journalId: integer("journal_id").references(() => journals.id),
  createdBy: integer("created_by").notNull().references(() => users.id),
  postedBy: integer("posted_by").references(() => users.id),
  postedAt: timestamp("posted_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("ar_invoices_company_number").on(t.companyId, t.number)]);

export const arInvoiceLines = pgTable("ar_invoice_lines", {
  id: serial("id").primaryKey(),
  invoiceId: integer("invoice_id").notNull().references(() => arInvoices.id, { onDelete: "cascade" }),
  lineNo: integer("line_no").notNull(),
  itemId: integer("item_id").references(() => items.id),
  description: text("description").notNull(),
  kind: supplyKind("kind").notNull(),
  taxCategory: taxCategory("tax_category").notNull(),
  hsCode: varchar("hs_code", { length: 15 }),
  uom: varchar("uom", { length: 40 }),
  quantity: numeric("quantity", { precision: 18, scale: 4 }).notNull(),
  unitPrice: numeric("unit_price", { precision: 18, scale: 4 }).notNull(),
  retailPrice: money("retail_price"),
  amount: money("amount").notNull(),
  accountId: integer("account_id").notNull().references(() => accounts.id),
});

/** Every e-invoice API call (request and response) is stored for audit (PDF §5, §15). */
export const einvoiceSubmissions = pgTable("einvoice_submissions", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  invoiceId: integer("invoice_id").notNull().references(() => arInvoices.id),
  authority: jurisdiction("authority").notNull(),
  idempotencyKey: varchar("idempotency_key", { length: 80 }).notNull().unique(),
  request: jsonb("request").notNull(),
  response: jsonb("response"),
  httpStatus: integer("http_status"),
  outcome: varchar("outcome", { length: 20 }).notNull(), // accepted | rejected | error
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
});

export const arReceipts = pgTable("ar_receipts", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  number: varchar("number", { length: 30 }).notNull(),
  customerId: integer("customer_id").notNull().references(() => parties.id),
  receiptDate: date("receipt_date").notNull(),
  bankAccountId: integer("bank_account_id").notNull().references(() => bankAccounts.id),
  amountReceived: money("amount_received").notNull(),
  /** Income tax the customer deducted at source (becomes advance tax receivable). */
  whtDeducted: money("wht_deducted").notNull().default("0"),
  /** Sales tax the customer withheld under the Eleventh Schedule. */
  stWithheld: money("st_withheld").notNull().default("0"),
  certificateNo: varchar("certificate_no", { length: 40 }),
  instrumentNo: varchar("instrument_no", { length: 40 }),
  status: docStatus("status").notNull().default("draft"),
  journalId: integer("journal_id").references(() => journals.id),
  reversedOn: date("reversed_on"),
  createdBy: integer("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("ar_receipts_company_number").on(t.companyId, t.number)]);

export const arReceiptAllocations = pgTable("ar_receipt_allocations", {
  id: serial("id").primaryKey(),
  receiptId: integer("receipt_id").notNull().references(() => arReceipts.id, { onDelete: "cascade" }),
  invoiceId: integer("invoice_id").notNull().references(() => arInvoices.id),
  amount: money("amount").notNull(), // gross amount of the invoice settled (cash + tax withheld)
});

// ───────────────────────────── Accounts Payable ─────────────────────────────
export const apBills = pgTable("ap_bills", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  number: varchar("number", { length: 30 }).notNull(),
  docType: apDocType("doc_type").notNull().default("bill"),
  vendorId: integer("vendor_id").notNull().references(() => parties.id),
  billDate: date("bill_date").notNull(),
  dueDate: date("due_date").notNull(),
  supplierInvoiceNo: varchar("supplier_invoice_no", { length: 60 }).notNull(),
  /** FBR invoice number printed on the supplier's invoice — validated before input tax is claimed. */
  supplierFbrInvoiceNo: varchar("supplier_fbr_invoice_no", { length: 60 }),
  locationId: integer("location_id").references(() => locations.id),
  departmentId: integer("department_id").references(() => departments.id),
  placeOfSupply: province("place_of_supply").notNull(),
  projectId: integer("project_id").references((): AnyPgColumn => projects.id),
  originalBillId: integer("original_bill_id").references((): AnyPgColumn => apBills.id),
  whtCategoryId: integer("wht_category_id").references(() => whtCategories.id),
  notes: text("notes"),
  status: docStatus("status").notNull().default("draft"),
  subtotal: money("subtotal").notNull().default("0"),
  taxTotal: money("tax_total").notNull().default("0"),
  /** Amount owed to the vendor (excludes reverse-charge tax, which is paid to the authority). */
  total: money("total").notNull().default("0"),
  amountPaid: money("amount_paid").notNull().default("0"),
  vendorSnapshot: jsonb("vendor_snapshot"),
  /** Manual tax: amounts typed over the engine's, keyed "lineNo:taxCode". Empty = automatic. */
  taxOverrides: jsonb("tax_overrides").$type<Record<string, string>>(),
  taxOverrideReason: text("tax_override_reason"),
  /** False when a note changes only the price, or the supply is an advance: stock is not touched. */
  goodsMoved: boolean("goods_moved").notNull().default(true),
  validationWarnings: jsonb("validation_warnings"),
  /** Purchase order this bill was made from (three-way match). */
  poId: integer("po_id").references((): AnyPgColumn => purchaseOrders.id),
  /** Who accepted a price outside the matching tolerance. */
  matchApprovedBy: integer("match_approved_by").references(() => users.id),
  journalId: integer("journal_id").references(() => journals.id),
  createdBy: integer("created_by").notNull().references(() => users.id),
  postedBy: integer("posted_by").references(() => users.id),
  postedAt: timestamp("posted_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("ap_bills_company_number").on(t.companyId, t.number),
  // The same supplier invoice cannot be booked twice.
  uniqueIndex("ap_bills_supplier_invoice").on(t.companyId, t.vendorId, t.supplierInvoiceNo, t.docType),
]);

export const apBillLines = pgTable("ap_bill_lines", {
  id: serial("id").primaryKey(),
  billId: integer("bill_id").notNull().references(() => apBills.id, { onDelete: "cascade" }),
  lineNo: integer("line_no").notNull(),
  itemId: integer("item_id").references(() => items.id),
  description: text("description").notNull(),
  kind: supplyKind("kind").notNull(),
  taxCategory: taxCategory("tax_category").notNull(),
  quantity: numeric("quantity", { precision: 18, scale: 4 }).notNull(),
  unitPrice: numeric("unit_price", { precision: 18, scale: 4 }).notNull(),
  retailPrice: money("retail_price"),
  amount: money("amount").notNull(),
  accountId: integer("account_id").notNull().references(() => accounts.id),
  poLineId: integer("po_line_id").references((): AnyPgColumn => purchaseOrderLines.id),
});

/** One row per tax per document line, with the exact rule version used (PDF §5 "Tax line table"). */
export const documentTaxLines = pgTable("document_tax_lines", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  docType: varchar("doc_type", { length: 20 }).notNull(), // ar_invoice | ap_bill
  docId: integer("doc_id").notNull(),
  docLineId: integer("doc_line_id").notNull(),
  taxCodeId: integer("tax_code_id").notNull().references(() => taxCodes.id),
  taxCode: varchar("tax_code", { length: 30 }).notNull(),
  ruleVersion: integer("rule_version").notNull(),
  taxType: taxType("tax_type").notNull(),
  jurisdiction: jurisdiction("jurisdiction").notNull(),
  taxCategory: taxCategory("tax_category").notNull(),
  baseAmount: money("base_amount").notNull(),
  rate: rate("rate").notNull(),
  amount: money("amount").notNull(),
  creditable: boolean("creditable").notNull().default(true),
  isReverseCharge: boolean("is_reverse_charge").notNull().default(false),
  accountId: integer("account_id").notNull().references(() => accounts.id),
  /** Human-readable reasons the engine produced (e.g. "buyer not registered → further tax"). */
  reasons: jsonb("reasons"),
}, (t) => [index("doc_tax_lines_doc").on(t.companyId, t.docType, t.docId)]);

// ───────────────────────────── Cash and bank ─────────────────────────────
export const bankAccounts = pgTable("bank_accounts", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  name: text("name").notNull(),
  bankName: text("bank_name"),
  iban: varchar("iban", { length: 34 }),
  currency: varchar("currency", { length: 3 }).notNull().default("PKR"),
  glAccountId: integer("gl_account_id").notNull().references(() => accounts.id),
  isActive: boolean("is_active").notNull().default(true),
});

export const apPayments = pgTable("ap_payments", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  number: varchar("number", { length: 30 }).notNull(),
  vendorId: integer("vendor_id").notNull().references(() => parties.id),
  paymentDate: date("payment_date").notNull(),
  bankAccountId: integer("bank_account_id").notNull().references(() => bankAccounts.id),
  grossAmount: money("gross_amount").notNull(), // payable settled
  whtAmount: money("wht_amount").notNull().default("0"),
  netAmount: money("net_amount").notNull(), // paid from bank
  instrumentNo: varchar("instrument_no", { length: 40 }),
  status: paymentStatus("status").notNull().default("draft"),
  journalId: integer("journal_id").references(() => journals.id),
  reversedOn: date("reversed_on"),
  createdBy: integer("created_by").notNull().references(() => users.id),
  approvedBy: integer("approved_by").references(() => users.id),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  postedBy: integer("posted_by").references(() => users.id),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("ap_payments_company_number").on(t.companyId, t.number)]);

export const apPaymentAllocations = pgTable("ap_payment_allocations", {
  id: serial("id").primaryKey(),
  paymentId: integer("payment_id").notNull().references(() => apPayments.id, { onDelete: "cascade" }),
  billId: integer("bill_id").notNull().references(() => apBills.id),
  amount: money("amount").notNull(), // gross payable settled on this bill
});

/** Withholding register (PDF §5 "Withholding table"): both directions, with ATL status at the time. */
export const withholdingEntries = pgTable("withholding_entries", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  direction: whtDirection("direction").notNull(),
  partyId: integer("party_id").notNull().references(() => parties.id),
  paymentId: integer("payment_id").references(() => apPayments.id),
  receiptId: integer("receipt_id").references(() => arReceipts.id),
  billId: integer("bill_id").references(() => apBills.id),
  categoryId: integer("category_id").references(() => whtCategories.id),
  taxType: taxType("tax_type").notNull(),
  section: varchar("section", { length: 40 }),
  entryDate: date("entry_date").notNull(),
  periodId: integer("period_id").notNull().references(() => periods.id),
  baseAmount: money("base_amount").notNull(),
  rate: rate("rate"),
  amount: money("amount").notNull(),
  payeeAtlStatus: atlStatus("payee_atl_status"),
  payeeType: registrationType("payee_type"),
  certificateNo: varchar("certificate_no", { length: 40 }),
  challanNo: varchar("challan_no", { length: 40 }), // CPR number once deposited
  depositedOn: date("deposited_on"),
  accountId: integer("account_id").notNull().references(() => accounts.id),
  createdAt: createdAt(),
}, (t) => [index("wht_entries_period").on(t.companyId, t.periodId, t.direction)]);


// ───────────────────────────── Fixed Assets ─────────────────────────────
export const assetCategories = pgTable("asset_categories", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  code: varchar("code", { length: 20 }).notNull(),
  name: text("name").notNull(),
  assetAccountId: integer("asset_account_id").notNull().references(() => accounts.id),
  accumAccountId: integer("accum_account_id").references(() => accounts.id),
  expenseAccountId: integer("expense_account_id").references(() => accounts.id),
  method: deprMethod("method").notNull().default("straight_line"),
  lifeMonths: integer("life_months"),
  /** Annual rate for reducing balance, percent. */
  rbRate: rate("rb_rate"),
  /** Income Tax Ordinance Third Schedule normal depreciation rate, percent (tax register only). */
  taxRate: rate("tax_rate"),
  isActive: boolean("is_active").notNull().default(true),
}, (t) => [uniqueIndex("asset_categories_code").on(t.companyId, t.code)]);

export const fixedAssets = pgTable("fixed_assets", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  number: varchar("number", { length: 30 }).notNull(),
  description: text("description").notNull(),
  categoryId: integer("category_id").notNull().references(() => assetCategories.id),
  tagNo: varchar("tag_no", { length: 40 }),
  serialNo: varchar("serial_no", { length: 60 }),
  locationId: integer("location_id").references(() => locations.id),
  departmentId: integer("department_id").references(() => departments.id),
  custodian: text("custodian"),
  vendorId: integer("vendor_id").references(() => parties.id),
  apBillId: integer("ap_bill_id").references(() => apBills.id),
  apBillLineId: integer("ap_bill_line_id").unique().references(() => apBillLines.id),
  /** Supplier invoice typed in on the asset form when there is no Payables bill (e.g. opening assets, cash purchases). */
  invoiceNo: varchar("invoice_no", { length: 60 }),
  invoiceDate: date("invoice_date"),
  inServiceDate: date("in_service_date").notNull(),
  cost: money("cost").notNull(),
  residualValue: money("residual_value").notNull().default("0"),
  method: deprMethod("method").notNull(),
  lifeMonths: integer("life_months"),
  rbRate: rate("rb_rate"),
  accumulatedDepr: money("accumulated_depr").notNull().default("0"),
  deprThrough: date("depr_through"),
  status: assetStatus("status").notNull().default("active"),
  additionJournalId: integer("addition_journal_id").references(() => journals.id),
  retiredOn: date("retired_on"),
  proceeds: money("proceeds"),
  retirementJournalId: integer("retirement_journal_id").references(() => journals.id),
  /** Units of production: the output expected over the asset's life. */
  unitsTotal: numeric("units_total", { precision: 18, scale: 4 }),
  /** After a revaluation or impairment, the book value and months still to be depreciated. */
  rebaseNbv: money("rebase_nbv"),
  rebaseMonths: integer("rebase_months"),
  createdBy: integer("created_by").references(() => users.id),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("fixed_assets_number").on(t.companyId, t.number)]);

export const faDepreciationRuns = pgTable("fa_depreciation_runs", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  periodId: integer("period_id").notNull().references(() => periods.id),
  totalAmount: money("total_amount").notNull(),
  assetCount: integer("asset_count").notNull(),
  journalId: integer("journal_id").references(() => journals.id),
  createdBy: integer("created_by").references(() => users.id),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("fa_runs_period").on(t.companyId, t.periodId)]);

export const faDepreciation = pgTable("fa_depreciation", {
  id: serial("id").primaryKey(),
  runId: integer("run_id").notNull().references(() => faDepreciationRuns.id),
  assetId: integer("asset_id").notNull().references(() => fixedAssets.id),
  periodId: integer("period_id").notNull().references(() => periods.id),
  amount: money("amount").notNull(),
}, (t) => [uniqueIndex("fa_depr_asset_period").on(t.assetId, t.periodId)]);

// ───────────────────────────── Cash Management ─────────────────────────────
export const bankStatements = pgTable("bank_statements", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  bankAccountId: integer("bank_account_id").notNull().references(() => bankAccounts.id),
  statementNo: varchar("statement_no", { length: 40 }).notNull(),
  statementDate: date("statement_date").notNull(),
  openingBalance: money("opening_balance").notNull(),
  closingBalance: money("closing_balance").notNull(),
  createdBy: integer("created_by").references(() => users.id),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("bank_statements_no").on(t.bankAccountId, t.statementNo)]);

export const bankStatementLines = pgTable("bank_statement_lines", {
  id: serial("id").primaryKey(),
  statementId: integer("statement_id").notNull().references(() => bankStatements.id, { onDelete: "cascade" }),
  lineNo: integer("line_no").notNull(),
  txnDate: date("txn_date").notNull(),
  description: text("description").notNull(),
  reference: varchar("reference", { length: 60 }),
  /** Signed: positive = money in (deposit), negative = money out (withdrawal). */
  amount: money("amount").notNull(),
  status: stmtLineStatus("status").notNull().default("unreconciled"),
  /** The ledger line this statement line was matched to (each ledger line can be matched once). */
  journalLineId: integer("journal_line_id").unique().references(() => journalLines.id),
  /** Journal created from this line (bank charges, profit on deposit…). */
  createdJournalId: integer("created_journal_id").references(() => journals.id),
  reconciledBy: integer("reconciled_by").references(() => users.id),
  reconciledAt: timestamp("reconciled_at", { withTimezone: true }),
});

export const bankTransfers = pgTable("bank_transfers", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  number: varchar("number", { length: 30 }).notNull(),
  fromBankId: integer("from_bank_id").notNull().references(() => bankAccounts.id),
  toBankId: integer("to_bank_id").notNull().references(() => bankAccounts.id),
  transferDate: date("transfer_date").notNull(),
  amount: money("amount").notNull(),
  reference: varchar("reference", { length: 60 }),
  journalId: integer("journal_id").references(() => journals.id),
  createdBy: integer("created_by").references(() => users.id),
  createdAt: createdAt(),
});

// ───────────── Approvals (four-eyes control for period close/reopen and tax-return unlock) ─────────────
export const approvalKind = pgEnum("approval_kind", ["period_close", "period_reopen", "tax_unlock"]);
export const approvalStatus = pgEnum("approval_status", ["pending", "approved", "rejected", "withdrawn"]);

export const approvalRequests = pgTable("approval_requests", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  kind: approvalKind("kind").notNull(),
  periodId: integer("period_id").notNull().references(() => periods.id),
  jurisdiction: jurisdiction("jurisdiction"),
  reason: text("reason").notNull(),
  status: approvalStatus("status").notNull().default("pending"),
  requestedBy: integer("requested_by").notNull().references(() => users.id),
  requestedAt: createdAt(),
  decidedBy: integer("decided_by").references(() => users.id),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  decisionNote: text("decision_note"),
}, (t) => [index("approval_requests_status").on(t.companyId, t.status)]);

// ───────────── Schedules: prepaids, deferred revenue, leases (IFRS 16), loans and deposits ─────────────
export const scheduleKind = pgEnum("schedule_kind", ["prepaid", "deferred_revenue", "lease", "loan", "deposit"]);
export const scheduleStatus = pgEnum("schedule_status", ["active", "completed", "terminated"]);
export type StoredLine = { accountId: number; debit: string; credit: string; description?: string | null };

export const schedules = pgTable("schedules", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  number: varchar("number", { length: 30 }).notNull(),
  kind: scheduleKind("kind").notNull(),
  name: text("name").notNull(),
  partyId: integer("party_id").references(() => parties.id),
  reference: varchar("reference", { length: 60 }),
  startDate: date("start_date").notNull(),
  endDate: date("end_date").notNull(),
  amount: money("amount").notNull(),
  annualRate: rate("annual_rate").notNull().default("0"),
  /** Everything entered on the form, kept so the calculation can be explained later. */
  terms: jsonb("terms").$type<Record<string, string | number | null>>().notNull(),
  departmentId: integer("department_id").references(() => departments.id),
  locationId: integer("location_id").references(() => locations.id),
  status: scheduleStatus("status").notNull().default("active"),
  journalId: integer("journal_id").references(() => journals.id),
  closedOn: date("closed_on"),
  closingJournalId: integer("closing_journal_id").references(() => journals.id),
  createdBy: integer("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("schedules_number").on(t.companyId, t.number)]);

export const scheduleLines = pgTable("schedule_lines", {
  id: serial("id").primaryKey(),
  scheduleId: integer("schedule_id").notNull().references(() => schedules.id, { onDelete: "cascade" }),
  seq: integer("seq").notNull(),
  dueDate: date("due_date").notNull(),
  payment: money("payment").notNull().default("0"),
  principal: money("principal").notNull().default("0"),
  interest: money("interest").notNull().default("0"),
  depreciation: money("depreciation").notNull().default("0"),
  /** Balance left after this line (liability, loan, deposit or unamortised amount). */
  balance: money("balance").notNull(),
  lines: jsonb("lines").$type<StoredLine[]>().notNull(),
  journalId: integer("journal_id").references(() => journals.id),
}, (t) => [uniqueIndex("schedule_lines_seq").on(t.scheduleId, t.seq), index("schedule_lines_due").on(t.dueDate)]);

// ───────────── Budgets ─────────────
export const budgetStatus = pgEnum("budget_status", ["draft", "submitted", "approved", "superseded"]);
export const budgetControl = pgEnum("budget_control", ["none", "warn", "block"]);

export const budgets = pgTable("budgets", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  fiscalYearId: integer("fiscal_year_id").notNull().references(() => fiscalYears.id),
  name: text("name").notNull(),
  scenario: varchar("scenario", { length: 20 }).notNull().default("base"),
  version: integer("version").notNull().default(1),
  status: budgetStatus("status").notNull().default("draft"),
  /** What happens when spending passes the budget: nothing, a warning, or the posting is refused. */
  control: budgetControl("control").notNull().default("warn"),
  isFrozen: boolean("is_frozen").notNull().default(false),
  createdBy: integer("created_by").notNull().references(() => users.id),
  approvedBy: integer("approved_by").references(() => users.id),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("budgets_version").on(t.companyId, t.fiscalYearId, t.scenario, t.version)]);

export const budgetLines = pgTable("budget_lines", {
  id: serial("id").primaryKey(),
  budgetId: integer("budget_id").notNull().references(() => budgets.id, { onDelete: "cascade" }),
  accountId: integer("account_id").notNull().references(() => accounts.id),
  departmentId: integer("department_id").references(() => departments.id),
  periodId: integer("period_id").notNull().references(() => periods.id),
  amount: money("amount").notNull(),
}, (t) => [index("budget_lines_key").on(t.budgetId, t.accountId, t.departmentId, t.periodId)]);

// ───────────── Purchase orders and goods received ─────────────
export const poStatus = pgEnum("po_status", ["draft", "pending_approval", "approved", "closed", "cancelled"]);

export const purchaseOrders = pgTable("purchase_orders", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  number: varchar("number", { length: 30 }).notNull(),
  vendorId: integer("vendor_id").notNull().references(() => parties.id),
  orderDate: date("order_date").notNull(),
  expectedDate: date("expected_date"),
  locationId: integer("location_id").references(() => locations.id),
  departmentId: integer("department_id").references(() => departments.id),
  notes: text("notes"),
  status: poStatus("status").notNull().default("draft"),
  total: money("total").notNull(),
  createdBy: integer("created_by").notNull().references(() => users.id),
  approvedBy: integer("approved_by").references(() => users.id),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("purchase_orders_number").on(t.companyId, t.number)]);

export const purchaseOrderLines = pgTable("purchase_order_lines", {
  id: serial("id").primaryKey(),
  poId: integer("po_id").notNull().references(() => purchaseOrders.id, { onDelete: "cascade" }),
  lineNo: integer("line_no").notNull(),
  itemId: integer("item_id").references(() => items.id),
  description: text("description").notNull(),
  kind: supplyKind("kind").notNull(),
  quantity: numeric("quantity", { precision: 18, scale: 4 }).notNull(),
  unitPrice: numeric("unit_price", { precision: 18, scale: 4 }).notNull(),
  accountId: integer("account_id").notNull().references(() => accounts.id),
  receivedQty: numeric("received_qty", { precision: 18, scale: 4 }).notNull().default("0"),
  billedQty: numeric("billed_qty", { precision: 18, scale: 4 }).notNull().default("0"),
});

export const goodsReceipts = pgTable("goods_receipts", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  number: varchar("number", { length: 30 }).notNull(),
  poId: integer("po_id").notNull().references(() => purchaseOrders.id),
  receiptDate: date("receipt_date").notNull(),
  deliveryNote: varchar("delivery_note", { length: 60 }),
  status: varchar("status", { length: 12 }).notNull().default("posted"), // posted | reversed
  journalId: integer("journal_id").references(() => journals.id),
  createdBy: integer("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("goods_receipts_number").on(t.companyId, t.number)]);

export const goodsReceiptLines = pgTable("goods_receipt_lines", {
  id: serial("id").primaryKey(),
  receiptId: integer("receipt_id").notNull().references(() => goodsReceipts.id, { onDelete: "cascade" }),
  poLineId: integer("po_line_id").notNull().references(() => purchaseOrderLines.id),
  quantity: numeric("quantity", { precision: 18, scale: 4 }).notNull(),
  amount: money("amount").notNull(),
});

// ───────────── Expense claims and staff advances ─────────────
export const expenseCategories = pgTable("expense_categories", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  name: text("name").notNull(),
  accountId: integer("account_id").notNull().references(() => accounts.id),
  /** Most that may be claimed on one line; blank = no limit. */
  lineLimit: money("line_limit"),
  /** A receipt number is needed at or above this amount; blank = never. */
  receiptAbove: money("receipt_above"),
  isActive: boolean("is_active").notNull().default(true),
}, (t) => [uniqueIndex("expense_categories_name").on(t.companyId, t.name)]);

export const claimStatus = pgEnum("claim_status", ["draft", "submitted", "approved", "rejected", "paid"]);
export const expenseClaims = pgTable("expense_claims", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  number: varchar("number", { length: 30 }).notNull(),
  employee: text("employee").notNull(),
  departmentId: integer("department_id").references(() => departments.id),
  projectId: integer("project_id").references((): AnyPgColumn => projects.id),
  purpose: text("purpose").notNull(),
  claimDate: date("claim_date").notNull(),
  total: money("total").notNull(),
  advanceId: integer("advance_id").references((): AnyPgColumn => employeeAdvances.id),
  advanceUsed: money("advance_used").notNull().default("0"),
  status: claimStatus("status").notNull().default("draft"),
  decisionNote: text("decision_note"),
  approvedBy: integer("approved_by").references(() => users.id),
  journalId: integer("journal_id").references(() => journals.id),
  paidOn: date("paid_on"),
  paymentJournalId: integer("payment_journal_id").references(() => journals.id),
  createdBy: integer("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("expense_claims_number").on(t.companyId, t.number)]);

export const expenseClaimLines = pgTable("expense_claim_lines", {
  id: serial("id").primaryKey(),
  claimId: integer("claim_id").notNull().references(() => expenseClaims.id, { onDelete: "cascade" }),
  lineNo: integer("line_no").notNull(),
  expenseDate: date("expense_date").notNull(),
  categoryId: integer("category_id").notNull().references(() => expenseCategories.id),
  description: text("description").notNull(),
  receiptNo: varchar("receipt_no", { length: 60 }),
  amount: money("amount").notNull(),
});

export const employeeAdvances = pgTable("employee_advances", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  number: varchar("number", { length: 30 }).notNull(),
  employee: text("employee").notNull(),
  purpose: text("purpose").notNull(),
  advanceDate: date("advance_date").notNull(),
  amount: money("amount").notNull(),
  /** Used by approved claims or returned by the employee. */
  settled: money("settled").notNull().default("0"),
  journalId: integer("journal_id").references(() => journals.id),
  createdBy: integer("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("employee_advances_number").on(t.companyId, t.number)]);

// ───────────── Credit control ─────────────
export const collectionNotes = pgTable("collection_notes", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  partyId: integer("party_id").notNull().references(() => parties.id),
  invoiceId: integer("invoice_id").references(() => arInvoices.id),
  kind: varchar("kind", { length: 12 }).notNull(), // call | email | visit | promise | dispute | letter
  note: text("note").notNull(),
  promiseDate: date("promise_date"),
  amount: money("amount"),
  status: varchar("status", { length: 12 }).notNull().default("done"), // done | open | kept | broken | resolved
  createdBy: integer("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [index("collection_notes_party").on(t.partyId)]);

/** Bad debts written off against posted invoices. */
export const arWriteOffs = pgTable("ar_write_offs", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  invoiceId: integer("invoice_id").notNull().references(() => arInvoices.id),
  writeOffDate: date("write_off_date").notNull(),
  amount: money("amount").notNull(),
  reason: text("reason").notNull(),
  journalId: integer("journal_id").references(() => journals.id),
  createdBy: integer("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
});

export const eclRuns = pgTable("ecl_runs", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  asOf: date("as_of").notNull(),
  rates: jsonb("rates").$type<Record<string, string>>().notNull(),
  exposure: jsonb("exposure").$type<Record<string, string>>().notNull(),
  required: money("required").notNull(),
  adjustment: money("adjustment").notNull(),
  journalId: integer("journal_id").references(() => journals.id),
  createdBy: integer("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
});

// ───────────── Month-end close, reconciliation sign-off and year-end ─────────────
export const closeTasks = pgTable("close_tasks", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  periodId: integer("period_id").notNull().references(() => periods.id),
  seq: integer("seq").notNull(),
  title: text("title").notNull(),
  ownerId: integer("owner_id").references(() => users.id),
  dueDate: date("due_date"),
  /** The task (by seq, same period) that must be finished first. */
  dependsOnSeq: integer("depends_on_seq"),
  doneBy: integer("done_by").references(() => users.id),
  doneAt: timestamp("done_at", { withTimezone: true }),
  note: text("note"),
}, (t) => [uniqueIndex("close_tasks_seq").on(t.companyId, t.periodId, t.seq)]);

export const reconSignoffs = pgTable("recon_signoffs", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  periodId: integer("period_id").notNull().references(() => periods.id),
  area: varchar("area", { length: 20 }).notNull(),
  ledger: money("ledger").notNull(),
  subledger: money("subledger").notNull(),
  explanation: text("explanation"),
  preparedBy: integer("prepared_by").notNull().references(() => users.id),
  preparedAt: createdAt(),
  reviewedBy: integer("reviewed_by").references(() => users.id),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
}, (t) => [uniqueIndex("recon_signoffs_area").on(t.companyId, t.periodId, t.area)]);

export const yearEndCloses = pgTable("year_end_closes", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  fiscalYearId: integer("fiscal_year_id").notNull().references(() => fiscalYears.id),
  profit: money("profit").notNull(),
  journalId: integer("journal_id").notNull().references(() => journals.id),
  undoneJournalId: integer("undone_journal_id").references(() => journals.id),
  createdBy: integer("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
});

// ───────────── Exchange rates and revaluation ─────────────
export const exchangeRates = pgTable("exchange_rates", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  currency: varchar("currency", { length: 3 }).notNull(),
  rateDate: date("rate_date").notNull(),
  /** PKR for one unit of the currency. */
  rate: numeric("rate", { precision: 18, scale: 6 }).notNull(),
  source: varchar("source", { length: 40 }),
  createdBy: integer("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("exchange_rates_day").on(t.companyId, t.currency, t.rateDate)]);

export const fxRevaluations = pgTable("fx_revaluations", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  bankAccountId: integer("bank_account_id").notNull().references(() => bankAccounts.id),
  asOf: date("as_of").notNull(),
  currency: varchar("currency", { length: 3 }).notNull(),
  foreignBalance: money("foreign_balance").notNull(),
  rate: numeric("rate", { precision: 18, scale: 6 }).notNull(),
  bookBefore: money("book_before").notNull(),
  difference: money("difference").notNull(),
  journalId: integer("journal_id").references(() => journals.id),
  createdBy: integer("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
});

// ───────────── Files attached to records ─────────────
export const attachments = pgTable("attachments", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  entity: varchar("entity", { length: 30 }).notNull(),
  entityId: integer("entity_id").notNull(),
  fileName: text("file_name").notNull(),
  mimeType: varchar("mime_type", { length: 100 }).notNull(),
  size: integer("size").notNull(),
  /** Base64, so files are included in every backup. */
  data: text("data").notNull(),
  uploadedBy: integer("uploaded_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [index("attachments_record").on(t.companyId, t.entity, t.entityId)]);

// ───────────── Stock ─────────────
/** Every change in stock, with its quantity and value. Balances are always the sum of these rows. */
export const stockMoves = pgTable("stock_moves", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  itemId: integer("item_id").notNull().references(() => items.id),
  locationId: integer("location_id").notNull().references(() => locations.id),
  moveDate: date("move_date").notNull(),
  kind: varchar("kind", { length: 20 }).notNull(),
  quantity: numeric("quantity", { precision: 18, scale: 4 }).notNull(),
  value: money("value").notNull(),
  docType: varchar("doc_type", { length: 20 }).notNull(), // ar_invoice | ap_bill | goods_receipt | stock_doc
  docId: integer("doc_id").notNull(),
  docNo: varchar("doc_no", { length: 30 }).notNull(),
  poLineId: integer("po_line_id").references(() => purchaseOrderLines.id),
  /** The move this one undoes. */
  reversesId: integer("reverses_id").references((): AnyPgColumn => stockMoves.id),
  journalId: integer("journal_id").references(() => journals.id),
  createdBy: integer("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [index("stock_moves_item").on(t.companyId, t.itemId, t.locationId, t.moveDate), index("stock_moves_doc").on(t.docType, t.docId), uniqueIndex("stock_moves_reverses").on(t.reversesId)]);

/** What is left of each delivery, for items costed first in, first out. */
export const stockLayers = pgTable("stock_layers", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  itemId: integer("item_id").notNull().references(() => items.id),
  locationId: integer("location_id").notNull().references(() => locations.id),
  layerDate: date("layer_date").notNull(),
  moveId: integer("move_id").notNull().references(() => stockMoves.id),
  quantity: numeric("quantity", { precision: 18, scale: 4 }).notNull(),
  qtyLeft: numeric("qty_left", { precision: 18, scale: 4 }).notNull(),
  valueLeft: money("value_left").notNull(),
}, (t) => [index("stock_layers_item").on(t.itemId, t.locationId, t.layerDate)]);

/** Opening stock, adjustments, internal use, transfers, counts, landed cost and write-downs. */
export const stockDocs = pgTable("stock_docs", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  number: varchar("number", { length: 30 }).notNull(),
  kind: varchar("kind", { length: 20 }).notNull(),
  docDate: date("doc_date").notNull(),
  locationId: integer("location_id").references(() => locations.id),
  toLocationId: integer("to_location_id").references(() => locations.id),
  /** The other side of the entry. Blank on opening stock = the value is already in the ledger. */
  accountId: integer("account_id").references(() => accounts.id),
  departmentId: integer("department_id").references(() => departments.id),
  reason: text("reason").notNull(),
  /** Landed cost: how the amount is shared, and the delivery it belongs to. */
  method: varchar("method", { length: 10 }),
  amount: money("amount"),
  receiptId: integer("receipt_id").references(() => goodsReceipts.id),
  billId: integer("bill_id").references(() => apBills.id),
  status: varchar("status", { length: 20 }).notNull().default("pending_approval"), // draft | pending_approval | posted | rejected | cancelled | reversed
  journalId: integer("journal_id").references(() => journals.id),
  createdBy: integer("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
  approvedBy: integer("approved_by").references(() => users.id),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
}, (t) => [uniqueIndex("stock_docs_number").on(t.companyId, t.number)]);

export const stockDocLines = pgTable("stock_doc_lines", {
  id: serial("id").primaryKey(),
  docId: integer("doc_id").notNull().references(() => stockDocs.id, { onDelete: "cascade" }),
  lineNo: integer("line_no").notNull(),
  itemId: integer("item_id").notNull().references(() => items.id),
  /** Signed for adjustments; the counted quantity for counts (blank = not counted). */
  quantity: numeric("quantity", { precision: 18, scale: 4 }),
  systemQty: numeric("system_qty", { precision: 18, scale: 4 }),
  unitCost: numeric("unit_cost", { precision: 18, scale: 4 }),
  value: money("value"),
  moveId: integer("move_id").references(() => stockMoves.id),
});

// ───────────── Payroll ─────────────
export type TaxSlab = { over: string; fixed: string; rate: string };
/** Salary tax slabs and contribution rates, from a date. A posted payslip keeps its own figures, so later changes never touch it. */
export const payrollRates = pgTable("payroll_rates", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  effectiveFrom: date("effective_from").notNull(),
  slabs: jsonb("slabs").$type<TaxSlab[]>().notNull(),
  /** The notified wage EOBI is worked out on. Blank until someone enters the current figure. */
  eobiWage: money("eobi_wage"),
  eobiEmployer: rate("eobi_employer").notNull().default("5"),
  eobiEmployee: rate("eobi_employee").notNull().default("1"),
  sessiRate: rate("sessi_rate").notNull().default("6"),
  sessiLimit: money("sessi_limit"),
  note: text("note"),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("payroll_rates_from").on(t.companyId, t.effectiveFrom)]);

/** Allowances, overtime, bonuses and deductions other than basic pay and the statutory ones. */
export const payComponents = pgTable("pay_components", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  name: text("name").notNull(),
  kind: varchar("kind", { length: 10 }).notNull(), // earning | deduction
  tax: varchar("tax", { length: 10 }).notNull().default("taxable"), // taxable | exempt | medical (free of tax up to 10% of basic)
  accountId: integer("account_id").notNull().references(() => accounts.id),
  isActive: boolean("is_active").notNull().default(true),
}, (t) => [uniqueIndex("pay_components_name").on(t.companyId, t.name)]);

export const employees = pgTable("employees", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  code: varchar("code", { length: 20 }).notNull(),
  name: text("name").notNull(),
  cnic: varchar("cnic", { length: 15 }),
  designation: text("designation"),
  departmentId: integer("department_id").references(() => departments.id),
  locationId: integer("location_id").references(() => locations.id),
  joinDate: date("join_date").notNull(),
  leaveDate: date("leave_date"),
  bankName: text("bank_name"),
  iban: varchar("iban", { length: 24 }),
  eobi: boolean("eobi").notNull().default(false),
  eobiNo: varchar("eobi_no", { length: 30 }),
  sessi: boolean("sessi").notNull().default(false),
  pfEmployee: rate("pf_employee").notNull().default("0"),
  pfEmployer: rate("pf_employer").notNull().default("0"),
  gratuity: boolean("gratuity").notNull().default(false),
  /** Pay and tax already recorded elsewhere in this tax year (before this system, or by a previous employer). */
  openingYear: integer("opening_year"),
  openingTaxable: money("opening_taxable").notNull().default("0"),
  openingTax: money("opening_tax").notNull().default("0"),
  openingGratuity: money("opening_gratuity").notNull().default("0"),
  createdBy: integer("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("employees_code").on(t.companyId, t.code)]);

/** Each change of salary, from the first of a month. */
export const employeeSalaries = pgTable("employee_salaries", {
  id: serial("id").primaryKey(),
  employeeId: integer("employee_id").notNull().references(() => employees.id),
  effectiveFrom: date("effective_from").notNull(),
  basic: money("basic").notNull(),
  items: jsonb("items").$type<{ componentId: number; amount: string }[]>().notNull(),
  reason: text("reason"),
  createdBy: integer("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("employee_salaries_from").on(t.employeeId, t.effectiveFrom)]);

export const payrollRuns = pgTable("payroll_runs", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  number: varchar("number", { length: 30 }).notNull(),
  month: varchar("month", { length: 7 }).notNull(), // 2026-12
  journalDate: date("journal_date").notNull(),
  status: varchar("status", { length: 20 }).notNull().default("draft"), // draft | pending_approval | posted | cancelled | reversed
  note: text("note"),
  journalId: integer("journal_id").references(() => journals.id),
  reversedOn: date("reversed_on"),
  createdBy: integer("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
  submittedBy: integer("submitted_by").references(() => users.id),
  approvedBy: integer("approved_by").references(() => users.id),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
}, (t) => [uniqueIndex("payroll_runs_number").on(t.companyId, t.number), uniqueIndex("payroll_runs_month").on(t.companyId, t.month).where(sql`status not in ('cancelled', 'reversed')`)]);

/** Money paid out for a run: net salaries, and deductions and contributions passed on. */
export const payrollPayments = pgTable("payroll_payments", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => companies.id),
  runId: integer("run_id").notNull().references(() => payrollRuns.id),
  kind: varchar("kind", { length: 10 }).notNull(), // salary | tax | eobi | sessi | pf
  payDate: date("pay_date").notNull(),
  bankAccountId: integer("bank_account_id").notNull().references(() => bankAccounts.id),
  amount: money("amount").notNull(),
  reference: varchar("reference", { length: 60 }),
  journalId: integer("journal_id").references(() => journals.id),
  cancelledOn: date("cancelled_on"),
  createdBy: integer("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [index("payroll_payments_run").on(t.runId, t.kind)]);

export type SlipInputs = { items: { componentId: number; amount: string }[]; advances: { advanceId: number; amount: string }[] };
export type SlipCalc = { taxYear: number; earned: string; ahead: string; annual: string; annualTax: string; taxSoFar: string; monthsLeft: number; tax: string };
export const payslips = pgTable("payslips", {
  id: serial("id").primaryKey(),
  runId: integer("run_id").notNull().references(() => payrollRuns.id, { onDelete: "cascade" }),
  employeeId: integer("employee_id").notNull().references(() => employees.id),
  departmentId: integer("department_id").references(() => departments.id),
  locationId: integer("location_id").references(() => locations.id),
  monthDays: integer("month_days").notNull(),
  employedDays: integer("employed_days").notNull(),
  unpaidDays: numeric("unpaid_days", { precision: 5, scale: 2 }).notNull().default("0"),
  inputs: jsonb("inputs").$type<SlipInputs>().notNull(),
  taxManual: money("tax_manual"),
  taxReason: text("tax_reason"),
  gross: money("gross").notNull(),
  taxable: money("taxable").notNull(),
  incomeTax: money("income_tax").notNull(),
  deductions: money("deductions").notNull(),
  net: money("net").notNull(),
  employerCost: money("employer_cost").notNull(),
  calc: jsonb("calc").$type<SlipCalc>().notNull(),
  paymentId: integer("payment_id").references(() => payrollPayments.id),
}, (t) => [uniqueIndex("payslips_run_employee").on(t.runId, t.employeeId), index("payslips_employee").on(t.employeeId)]);

export const payslipLines = pgTable("payslip_lines", {
  id: serial("id").primaryKey(),
  slipId: integer("slip_id").notNull().references(() => payslips.id, { onDelete: "cascade" }),
  lineNo: integer("line_no").notNull(),
  kind: varchar("kind", { length: 10 }).notNull(), // earning | deduction | employer
  code: varchar("code", { length: 12 }).notNull(), // basic | item | advance | tax | eobi | sessi | pf | gratuity
  label: text("label").notNull(),
  amount: money("amount").notNull(),
  /** Charged for earnings and employer costs, credited for deductions. */
  accountId: integer("account_id").notNull().references(() => accounts.id),
  /** Employer costs: the liability they create. */
  liabilityId: integer("liability_id").references(() => accounts.id),
  componentId: integer("component_id").references(() => payComponents.id),
  advanceId: integer("advance_id").references(() => employeeAdvances.id),
}, (t) => [index("payslip_lines_slip").on(t.slipId)]);

// ═════════════ Projects, group accounts, cost accounting, controls and planning (migration 0009) ═════════════
const pk = () => serial("id").primaryKey();
const co = () => integer("company_id").notNull().references(() => companies.id);
const by = () => integer("created_by").notNull().references(() => users.id);
const qty = (name: string) => numeric(name, { precision: 18, scale: 4 });
const fx = (name: string) => numeric(name, { precision: 18, scale: 6 });

// ───────────── Projects ─────────────
/** A project is a tag on ledger lines, so its costs and income always agree with the ledger. */
export const projects = pgTable("projects", {
  id: pk(), companyId: co(),
  code: varchar("code", { length: 20 }).notNull(),
  name: text("name").notNull(),
  customerId: integer("customer_id").references((): AnyPgColumn => parties.id),
  manager: text("manager"),
  departmentId: integer("department_id").references(() => departments.id),
  startDate: date("start_date").notNull(),
  endDate: date("end_date"),
  contractValue: money("contract_value").notNull().default("0"),
  /** What the project is expected to cost in total, for percentage of completion. */
  forecastCost: money("forecast_cost"),
  status: varchar("status", { length: 12 }).notNull().default("active"), // active | on_hold | closed
  closedOn: date("closed_on"),
  createdBy: by(), createdAt: createdAt(),
}, (t) => [uniqueIndex("projects_code").on(t.companyId, t.code)]);

/** Work packages and billing milestones. A milestone that has been billed points at its invoice. */
export const projectTasks = pgTable("project_tasks", {
  id: pk(), projectId: integer("project_id").notNull().references(() => projects.id),
  name: text("name").notNull(),
  dueDate: date("due_date"),
  progress: rate("progress").notNull().default("0"),
  billAmount: money("bill_amount").notNull().default("0"),
  invoiceId: integer("invoice_id").references(() => arInvoices.id),
  createdAt: createdAt(),
}, (t) => [index("project_tasks_project").on(t.projectId)]);

export const projectBudgets = pgTable("project_budgets", {
  id: pk(), projectId: integer("project_id").notNull().references(() => projects.id),
  accountId: integer("account_id").notNull().references(() => accounts.id),
  amount: money("amount").notNull(),
}, (t) => [uniqueIndex("project_budgets_account").on(t.projectId, t.accountId)]);

/** Hours worked. Their cost is shown beside the ledger, not posted: the pay itself is already in payroll. */
export const timesheets = pgTable("timesheets", {
  id: pk(), companyId: co(),
  projectId: integer("project_id").notNull().references(() => projects.id),
  taskId: integer("task_id").references(() => projectTasks.id),
  workDate: date("work_date").notNull(),
  person: text("person").notNull(),
  hours: numeric("hours", { precision: 6, scale: 2 }).notNull(),
  costRate: money("cost_rate").notNull().default("0"),
  billable: boolean("billable").notNull().default(true),
  note: text("note"),
  status: varchar("status", { length: 12 }).notNull().default("submitted"), // submitted | approved | rejected
  approvedBy: integer("approved_by").references(() => users.id),
  createdBy: by(), createdAt: createdAt(),
}, (t) => [index("timesheets_project").on(t.projectId, t.workDate)]);

// ───────────── Joint ventures ─────────────
export const jointVentures = pgTable("joint_ventures", {
  id: pk(), companyId: co(),
  code: varchar("code", { length: 20 }).notNull(),
  name: text("name").notNull(),
  /** The venture's costs and income are the ledger lines of this project. */
  projectId: integer("project_id").notNull().references(() => projects.id),
  agreementRef: text("agreement_ref"),
  startDate: date("start_date").notNull(),
  endDate: date("end_date"),
  status: varchar("status", { length: 12 }).notNull().default("active"),
  createdBy: by(), createdAt: createdAt(),
}, (t) => [uniqueIndex("joint_ventures_code").on(t.companyId, t.code), uniqueIndex("joint_ventures_project").on(t.projectId)]);

export const jvPartners = pgTable("jv_partners", {
  id: pk(), jvId: integer("jv_id").notNull().references(() => jointVentures.id),
  partyId: integer("party_id").notNull().references(() => parties.id),
  share: rate("share").notNull(),
}, (t) => [uniqueIndex("jv_partners_party").on(t.jvId, t.partyId)]);

/** Partner billings (their share of net cost) and settlements. */
export const jvEntries = pgTable("jv_entries", {
  id: pk(), companyId: co(),
  jvId: integer("jv_id").notNull().references(() => jointVentures.id),
  number: varchar("number", { length: 30 }).notNull(),
  kind: varchar("kind", { length: 12 }).notNull(), // billing | settlement
  entryDate: date("entry_date").notNull(),
  partyId: integer("party_id").references(() => parties.id),
  /** Billing: total shared with partners. Settlement: received (positive) or paid (negative). */
  amount: money("amount").notNull(),
  detail: jsonb("detail").$type<{ partyId: number; share: string; amount: string }[]>(),
  journalId: integer("journal_id").references(() => journals.id),
  createdBy: by(), createdAt: createdAt(),
}, (t) => [index("jv_entries_jv").on(t.jvId)]);

// ───────────── Group accounts (IFRS 10, IAS 21) ─────────────
export const consEntities = pgTable("cons_entities", {
  id: pk(), companyId: co(),
  code: varchar("code", { length: 20 }).notNull(),
  name: text("name").notNull(),
  ownership: rate("ownership").notNull(),
  method: varchar("method", { length: 10 }).notNull().default("full"), // full | equity
  currency: varchar("currency", { length: 3 }).notNull().default("PKR"),
  acquiredOn: date("acquired_on").notNull(),
  /** What the parent paid, and where it sits in the parent's ledger. */
  investmentCost: money("investment_cost").notNull().default("0"),
  investmentAccountId: integer("investment_account_id").references(() => accounts.id),
  /** Fair value of net assets at acquisition, in PKR. */
  netAssetsAcquired: money("net_assets_acquired").notNull().default("0"),
  /** The entity's account code → our account code. Codes not listed are taken as they are. */
  accountMap: jsonb("account_map").$type<Record<string, string>>().notNull().default({}),
  isActive: boolean("is_active").notNull().default(true),
  createdBy: by(), createdAt: createdAt(),
}, (t) => [uniqueIndex("cons_entities_code").on(t.companyId, t.code)]);

export type ConsBalance = { code: string; name: string; amount: string };
export type ConsResult = Record<string, unknown>;
export const consRuns = pgTable("cons_runs", {
  id: pk(), companyId: co(),
  number: varchar("number", { length: 30 }).notNull(),
  fromDate: date("from_date").notNull(),
  asOf: date("as_of").notNull(),
  status: varchar("status", { length: 12 }).notNull().default("draft"), // draft | submitted | approved
  /** The figures as approved. */
  result: jsonb("result").$type<ConsResult>(),
  createdBy: by(), createdAt: createdAt(),
  approvedBy: integer("approved_by").references(() => users.id),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
}, (t) => [uniqueIndex("cons_runs_number").on(t.companyId, t.number)]);

/** One entity's trial balance for a run, in its own currency (debit positive). */
export const consPacks = pgTable("cons_packs", {
  id: pk(), runId: integer("run_id").notNull().references(() => consRuns.id, { onDelete: "cascade" }),
  entityId: integer("entity_id").notNull().references(() => consEntities.id),
  closingRate: fx("closing_rate").notNull().default("1"),
  averageRate: fx("average_rate").notNull().default("1"),
  equityRate: fx("equity_rate").notNull().default("1"),
  balances: jsonb("balances").$type<ConsBalance[]>().notNull(),
  createdBy: by(), createdAt: createdAt(),
}, (t) => [uniqueIndex("cons_packs_entity").on(t.runId, t.entityId)]);

export const consAdjustments = pgTable("cons_adjustments", {
  id: pk(), runId: integer("run_id").notNull().references(() => consRuns.id, { onDelete: "cascade" }),
  description: text("description").notNull(),
  lines: jsonb("lines").$type<{ code: string; amount: string }[]>().notNull(), // debit positive, sums to zero
  createdBy: by(), createdAt: createdAt(),
});

// ───────────── Allocations and journal rules ─────────────
export const allocationRules = pgTable("allocation_rules", {
  id: pk(), companyId: co(),
  name: text("name").notNull(),
  sourceDepartmentId: integer("source_department_id").notNull().references(() => departments.id),
  accountFrom: varchar("account_from", { length: 10 }).notNull(),
  accountTo: varchar("account_to", { length: 10 }).notNull(),
  /** What the cost is shared on: a fixed percentage, or units of a cost driver such as headcount or area. */
  basis: varchar("basis", { length: 12 }).notNull().default("percent"), // percent | driver | revenue
  driver: text("driver"),
  targets: jsonb("targets").$type<{ departmentId: number; value: string }[]>().notNull(),
  isActive: boolean("is_active").notNull().default(true),
  createdBy: by(), createdAt: createdAt(),
}, (t) => [uniqueIndex("allocation_rules_name").on(t.companyId, t.name)]);

export const allocationRuns = pgTable("allocation_runs", {
  id: pk(), companyId: co(),
  ruleId: integer("rule_id").notNull().references(() => allocationRules.id),
  periodId: integer("period_id").notNull().references(() => periods.id),
  amount: money("amount").notNull(),
  journalId: integer("journal_id").notNull().references(() => journals.id),
  reversedOn: date("reversed_on"),
  createdBy: by(), createdAt: createdAt(),
}, (t) => [uniqueIndex("allocation_runs_once").on(t.ruleId, t.periodId).where(sql`reversed_on is null`)]);

// ───────────── Accounting hub ─────────────
export type HubLine = { side: "debit" | "credit"; account: string; field: string; percent?: string; description?: string; department?: string };
/** How one kind of business event becomes a journal. */
export const hubRules = pgTable("hub_rules", {
  id: pk(), companyId: co(),
  eventType: varchar("event_type", { length: 40 }).notNull(),
  description: text("description").notNull(),
  lines: jsonb("lines").$type<HubLine[]>().notNull(),
  isActive: boolean("is_active").notNull().default(true),
  createdBy: by(), createdAt: createdAt(),
}, (t) => [uniqueIndex("hub_rules_type").on(t.companyId, t.eventType)]);

export const hubEvents = pgTable("hub_events", {
  id: pk(), companyId: co(),
  eventType: varchar("event_type", { length: 40 }).notNull(),
  reference: varchar("reference", { length: 60 }).notNull(),
  eventDate: date("event_date").notNull(),
  source: varchar("source", { length: 40 }).notNull(),
  data: jsonb("data").$type<Record<string, string>>().notNull(),
  status: varchar("status", { length: 10 }).notNull().default("new"), // new | posted | error | ignored
  error: text("error"),
  journalId: integer("journal_id").references(() => journals.id),
  createdBy: by(), createdAt: createdAt(),
}, (t) => [uniqueIndex("hub_events_reference").on(t.companyId, t.eventType, t.reference), index("hub_events_status").on(t.companyId, t.status)]);

// ───────────── Approval limits, levels and delegation ─────────────
export const approvalRules = pgTable("approval_rules", {
  id: pk(), companyId: co(),
  document: varchar("document", { length: 20 }).notNull(), // journal | payment | purchase_order | expense | stock | budget
  /** level: an extra signature needed at or above the amount. limit: the most this person may approve. */
  kind: varchar("kind", { length: 8 }).notNull(),
  level: integer("level").notNull().default(1),
  amount: money("amount").notNull().default("0"),
  departmentId: integer("department_id").references(() => departments.id),
  /** Who signs at this level, or whose limit this is. Blank on a level = anyone who may approve. */
  userId: integer("user_id").references(() => users.id),
  slaDays: integer("sla_days"),
  isActive: boolean("is_active").notNull().default(true),
  createdBy: by(), createdAt: createdAt(),
}, (t) => [index("approval_rules_document").on(t.companyId, t.document)]);

export const approvalDelegations = pgTable("approval_delegations", {
  id: pk(), companyId: co(),
  fromUserId: integer("from_user_id").notNull().references(() => users.id),
  toUserId: integer("to_user_id").notNull().references(() => users.id),
  startDate: date("start_date").notNull(),
  endDate: date("end_date").notNull(),
  reason: text("reason").notNull(),
  createdBy: by(), createdAt: createdAt(),
});

/** Signatures collected on a document that needs more than one. Cleared when it is sent back. */
export const approvalSteps = pgTable("approval_steps", {
  id: pk(), companyId: co(),
  document: varchar("document", { length: 20 }).notNull(),
  documentId: integer("document_id").notNull(),
  level: integer("level").notNull(),
  userId: integer("user_id").notNull().references(() => users.id),
  onBehalfOf: integer("on_behalf_of").references(() => users.id),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("approval_steps_level").on(t.companyId, t.document, t.documentId, t.level)]);

// ───────────── Audits ─────────────
export const auditEngagements = pgTable("audit_engagements", {
  id: pk(), companyId: co(),
  number: varchar("number", { length: 30 }).notNull(),
  title: text("title").notNull(),
  kind: varchar("kind", { length: 10 }).notNull(), // internal | external
  scope: text("scope").notNull(),
  leadAuditor: text("lead_auditor").notNull(),
  fromDate: date("from_date").notNull(),
  toDate: date("to_date").notNull(),
  dueDate: date("due_date"),
  status: varchar("status", { length: 12 }).notNull().default("planned"), // planned | in_progress | closed
  conclusion: text("conclusion"),
  closedOn: date("closed_on"),
  createdBy: by(), createdAt: createdAt(),
}, (t) => [uniqueIndex("audit_engagements_number").on(t.companyId, t.number)]);

/** Plan steps, information requests, working papers and findings of an audit. */
export const auditItems = pgTable("audit_items", {
  id: pk(), engagementId: integer("engagement_id").notNull().references(() => auditEngagements.id),
  kind: varchar("kind", { length: 10 }).notNull(), // step | request | workpaper | finding
  title: text("title").notNull(),
  detail: text("detail"),
  risk: varchar("risk", { length: 8 }), // high | medium | low
  recommendation: text("recommendation"),
  assignedTo: text("assigned_to"),
  dueDate: date("due_date"),
  response: text("response"),
  action: text("action"),
  actionDue: date("action_due"),
  status: varchar("status", { length: 12 }).notNull().default("open"), // open | responded | done
  doneBy: integer("done_by").references(() => users.id),
  doneOn: date("done_on"),
  createdBy: by(), createdAt: createdAt(),
}, (t) => [index("audit_items_engagement").on(t.engagementId, t.kind)]);

// ───────────── Manufacturing ─────────────
export const boms = pgTable("boms", {
  id: pk(), companyId: co(),
  itemId: integer("item_id").notNull().references(() => items.id),
  version: integer("version").notNull().default(1),
  /** Quantity of the finished item one batch makes. */
  outputQty: qty("output_qty").notNull().default("1"),
  labourHours: qty("labour_hours").notNull().default("0"),
  labourRate: money("labour_rate").notNull().default("0"),
  /** Overhead absorbed for each labour hour. */
  overheadRate: money("overhead_rate").notNull().default("0"),
  isActive: boolean("is_active").notNull().default(true),
  createdBy: by(), createdAt: createdAt(),
}, (t) => [uniqueIndex("boms_version").on(t.companyId, t.itemId, t.version)]);

export const bomLines = pgTable("bom_lines", {
  id: pk(), bomId: integer("bom_id").notNull().references(() => boms.id, { onDelete: "cascade" }),
  itemId: integer("item_id").notNull().references(() => items.id),
  quantity: qty("quantity").notNull(),
  scrapPercent: rate("scrap_percent").notNull().default("0"),
  standardCost: qty("standard_cost").notNull().default("0"),
});

export const workOrders = pgTable("work_orders", {
  id: pk(), companyId: co(),
  number: varchar("number", { length: 30 }).notNull(),
  bomId: integer("bom_id").notNull().references(() => boms.id),
  itemId: integer("item_id").notNull().references(() => items.id),
  locationId: integer("location_id").notNull().references(() => locations.id),
  orderDate: date("order_date").notNull(),
  dueDate: date("due_date"),
  plannedQty: qty("planned_qty").notNull(),
  producedQty: qty("produced_qty").notNull().default("0"),
  scrappedQty: qty("scrapped_qty").notNull().default("0"),
  status: varchar("status", { length: 12 }).notNull().default("open"), // open | completed | cancelled
  completedOn: date("completed_on"),
  createdBy: by(), createdAt: createdAt(),
}, (t) => [uniqueIndex("work_orders_number").on(t.companyId, t.number)]);

/** Everything charged to and taken out of work in progress for a work order. */
export const workOrderEntries = pgTable("work_order_entries", {
  id: pk(), workOrderId: integer("work_order_id").notNull().references(() => workOrders.id),
  kind: varchar("kind", { length: 10 }).notNull(), // material | labour | output | variance
  entryDate: date("entry_date").notNull(),
  itemId: integer("item_id").references(() => items.id),
  quantity: qty("quantity").notNull().default("0"),
  /** Signed effect on work in progress. */
  amount: money("amount").notNull(),
  labour: money("labour").notNull().default("0"),
  overhead: money("overhead").notNull().default("0"),
  journalId: integer("journal_id").references(() => journals.id),
  createdBy: by(), createdAt: createdAt(),
}, (t) => [index("work_order_entries_order").on(t.workOrderId)]);

// ───────────── Revenue contracts (IFRS 15) ─────────────
export const revContracts = pgTable("rev_contracts", {
  id: pk(), companyId: co(),
  number: varchar("number", { length: 30 }).notNull(),
  name: text("name").notNull(),
  customerId: integer("customer_id").notNull().references(() => parties.id),
  projectId: integer("project_id").references(() => projects.id),
  startDate: date("start_date").notNull(),
  endDate: date("end_date").notNull(),
  price: money("price").notNull(),
  status: varchar("status", { length: 12 }).notNull().default("active"), // active | completed | cancelled
  createdBy: by(), createdAt: createdAt(),
}, (t) => [uniqueIndex("rev_contracts_number").on(t.companyId, t.number)]);

export const revObligations = pgTable("rev_obligations", {
  id: pk(), contractId: integer("contract_id").notNull().references(() => revContracts.id),
  description: text("description").notNull(),
  method: varchar("method", { length: 10 }).notNull(), // time | milestone | cost | usage
  standalonePrice: money("standalone_price").notNull(),
  /** Share of the contract price, in proportion to stand-alone prices. */
  allocated: money("allocated").notNull(),
  revenueAccountId: integer("revenue_account_id").notNull().references(() => accounts.id),
  startDate: date("start_date"),
  endDate: date("end_date"),
  /** Percent complete typed in, for milestones and usage. */
  progress: rate("progress").notNull().default("0"),
  recognised: money("recognised").notNull().default("0"),
});

export const revEntries = pgTable("rev_entries", {
  id: pk(), contractId: integer("contract_id").notNull().references(() => revContracts.id),
  kind: varchar("kind", { length: 12 }).notNull(), // recognise | modify | cancel
  entryDate: date("entry_date").notNull(),
  amount: money("amount").notNull(),
  detail: jsonb("detail"),
  journalId: integer("journal_id").references(() => journals.id),
  createdBy: by(), createdAt: createdAt(),
}, (t) => [index("rev_entries_contract").on(t.contractId)]);

// ───────────── Fixed asset events and usage ─────────────
/** Changes to an asset after it was added. The effect on cost and depreciation is kept, so past dates still reconcile. */
export const faEvents = pgTable("fa_events", {
  id: pk(), assetId: integer("asset_id").notNull().references(() => fixedAssets.id),
  kind: varchar("kind", { length: 12 }).notNull(), // revalue | impair | restore | transfer | reclass | split
  eventDate: date("event_date").notNull(),
  costChange: money("cost_change").notNull().default("0"),
  deprChange: money("depr_change").notNull().default("0"),
  surplusChange: money("surplus_change").notNull().default("0"),
  lossChange: money("loss_change").notNull().default("0"),
  note: text("note"),
  journalId: integer("journal_id").references(() => journals.id),
  createdBy: by(), createdAt: createdAt(),
}, (t) => [index("fa_events_asset").on(t.assetId)]);

export const faUsage = pgTable("fa_usage", {
  id: pk(), assetId: integer("asset_id").notNull().references(() => fixedAssets.id),
  periodId: integer("period_id").notNull().references(() => periods.id),
  units: qty("units").notNull(),
}, (t) => [uniqueIndex("fa_usage_period").on(t.assetId, t.periodId)]);

// ───────────── Receipts on account ─────────────
/** Money received in advance, later applied to invoices or refunded. */
export const arAdvanceUses = pgTable("ar_advance_uses", {
  id: pk(), companyId: co(),
  receiptId: integer("receipt_id").notNull().references(() => arReceipts.id),
  kind: varchar("kind", { length: 8 }).notNull(), // apply | refund
  useDate: date("use_date").notNull(),
  amount: money("amount").notNull(),
  invoiceId: integer("invoice_id").references(() => arInvoices.id),
  journalId: integer("journal_id").references(() => journals.id),
  createdBy: by(), createdAt: createdAt(),
}, (t) => [index("ar_advance_uses_receipt").on(t.receiptId)]);

export const recurringInvoices = pgTable("recurring_invoices", {
  id: pk(), companyId: co(),
  name: text("name").notNull(),
  customerId: integer("customer_id").notNull().references(() => parties.id),
  locationId: integer("location_id").references(() => locations.id),
  projectId: integer("project_id").references(() => projects.id),
  frequency: varchar("frequency", { length: 10 }).notNull(), // monthly | quarterly | yearly
  nextDate: date("next_date").notNull(),
  endDate: date("end_date"),
  lines: jsonb("lines").$type<{ itemId: number | null; description: string; quantity: string; unitPrice: string }[]>().notNull(),
  isActive: boolean("is_active").notNull().default(true),
  createdBy: by(), createdAt: createdAt(),
});

// ───────────── Planning ─────────────
export type PlanDrivers = { revenueGrowth: string; costOfSales: string; costGrowth: string; oneOff: string; collectionDays: string; paymentDays: string; capex: string };
export const planScenarios = pgTable("plan_scenarios", {
  id: pk(), companyId: co(),
  name: text("name").notNull(),
  kind: varchar("kind", { length: 10 }).notNull(), // best | expected | worst | other
  startDate: date("start_date").notNull(),
  months: integer("months").notNull().default(12),
  drivers: jsonb("drivers").$type<PlanDrivers>().notNull(),
  note: text("note"),
  createdBy: by(), createdAt: createdAt(),
}, (t) => [uniqueIndex("plan_scenarios_name").on(t.companyId, t.name)]);

// ───────────── Saved reports ─────────────
export type ReportDef = { rows: string; columns: string; measure: string; classes: string[]; accountFrom?: string; accountTo?: string; departmentId?: number | null; locationId?: number | null; projectId?: number | null };
export const savedReports = pgTable("saved_reports", {
  id: pk(), companyId: co(),
  name: text("name").notNull(),
  definition: jsonb("definition").$type<ReportDef>().notNull(),
  createdBy: by(), createdAt: createdAt(),
}, (t) => [uniqueIndex("saved_reports_name").on(t.companyId, t.name)]);

// ───────────── Dashboards people make themselves ─────────────
export const dashboards = pgTable("dashboards", {
  id: pk(), companyId: co(),
  name: text("name").notNull(),
  about: text("about").notNull().default(""),
  /** What it shows, checked by cleanBoard (src/lib/board-fields.ts). */
  definition: jsonb("definition").$type<BoardDef>().notNull(),
  /** Private unless shared with everyone who may see financial dashboards, or with the people listed. */
  everyone: boolean("everyone").notNull().default(false),
  sharedWith: jsonb("shared_with").$type<number[]>().notNull().default([]),
  createdBy: by(), createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("dashboards_name").on(t.companyId, t.createdBy, t.name)]);

// ───────────── API access ─────────────
export const apiKeys = pgTable("api_keys", {
  id: pk(), companyId: co(),
  name: text("name").notNull(),
  /** Only a hash is kept: the key itself is shown once. */
  keyHash: varchar("key_hash", { length: 64 }).notNull().unique(),
  prefix: varchar("prefix", { length: 12 }).notNull(),
  canWrite: boolean("can_write").notNull().default(false),
  expiresOn: date("expires_on"),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  createdBy: by(), createdAt: createdAt(),
});

export const apiCalls = pgTable("api_calls", {
  id: pk(), keyId: integer("key_id").notNull().references(() => apiKeys.id),
  method: varchar("method", { length: 6 }).notNull(),
  path: text("path").notNull(),
  status: integer("status").notNull(),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("api_calls_key").on(t.keyId, t.at)]);

// ───────────── Registers ─────────────
/** Record-keeping lists that post nothing: compliance calendar, covenants, insurance, policies… (src/lib/registers.ts). */
export const registerRecords = pgTable("register_records", {
  id: pk(), companyId: co(),
  register: varchar("register", { length: 30 }).notNull(),
  title: text("title").notNull(),
  dueDate: date("due_date"),
  amount: money("amount"),
  status: varchar("status", { length: 20 }).notNull(),
  data: jsonb("data").$type<Record<string, string>>().notNull(),
  approvedBy: integer("approved_by").references(() => users.id),
  createdBy: by(), createdAt: createdAt(),
}, (t) => [index("register_records_list").on(t.companyId, t.register, t.status), index("register_records_due").on(t.companyId, t.dueDate)]);

// ───────────── Notifications ─────────────
/** Messages to one person, shown under the bell: for example, that a request was declined. `createdBy` is who caused it. */
export const notifications = pgTable("notifications", {
  id: pk(), companyId: co(),
  userId: integer("user_id").notNull().references(() => users.id),
  title: text("title").notNull(),
  body: text("body"),
  href: text("href").notNull(),
  readAt: timestamp("read_at", { withTimezone: true }),
  createdBy: by(), createdAt: createdAt(),
}, (t) => [index("notifications_user").on(t.companyId, t.userId, t.readAt)]);

/** One uploaded file (Upload data): what it added, so it can be taken back as a whole. */
export const uploads = pgTable("uploads", {
  id: pk(), companyId: co(),
  kind: varchar("kind", { length: 20 }).notNull(),
  fileName: text("file_name").notNull(),
  added: integer("added").notNull(),
  skipped: integer("skipped").notNull().default(0),
  recordIds: jsonb("record_ids").$type<number[]>().notNull(),
  undoneAt: timestamp("undone_at", { withTimezone: true }),
  undoneBy: integer("undone_by").references(() => users.id),
  createdBy: by(), createdAt: createdAt(),
}, (t) => [index("uploads_company").on(t.companyId, t.id)]);
