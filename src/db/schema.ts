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
export const journalSource = pgEnum("journal_source", ["manual", "opening", "ar", "ap", "cash", "tax", "reversal"]);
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
  createdAt: createdAt(),
}, (t) => [uniqueIndex("users_company_email").on(t.companyId, t.email)]);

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
  debit: money("debit").notNull().default("0"),
  credit: money("credit").notNull().default("0"),
  description: text("description"),
  partyId: integer("party_id").references((): AnyPgColumn => parties.id),
  taxType: taxType("tax_type"),
  jurisdiction: jurisdiction("jurisdiction"),
}, (t) => [index("journal_lines_journal").on(t.journalId), index("journal_lines_account").on(t.accountId)]);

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
  validationWarnings: jsonb("validation_warnings"),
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

