CREATE TYPE "public"."account_class" AS ENUM('asset', 'liability', 'equity', 'revenue', 'cost_of_sales', 'operating_expense', 'other', 'income_tax', 'system');--> statement-breakpoint
CREATE TYPE "public"."ap_doc_type" AS ENUM('bill', 'debit_note', 'credit_note');--> statement-breakpoint
CREATE TYPE "public"."ar_doc_type" AS ENUM('invoice', 'credit_note', 'debit_note');--> statement-breakpoint
CREATE TYPE "public"."atl_status" AS ENUM('active', 'inactive', 'unknown');--> statement-breakpoint
CREATE TYPE "public"."doc_status" AS ENUM('draft', 'posted', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."einvoice_status" AS ENUM('not_required', 'pending', 'validated', 'submitted', 'accepted', 'rejected', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."journal_source" AS ENUM('manual', 'opening', 'ar', 'ap', 'cash', 'tax', 'reversal');--> statement-breakpoint
CREATE TYPE "public"."journal_status" AS ENUM('draft', 'pending_approval', 'approved', 'posted', 'reversed');--> statement-breakpoint
CREATE TYPE "public"."jurisdiction" AS ENUM('FBR', 'SRB', 'PRA', 'KPRA', 'BRA', 'ICT');--> statement-breakpoint
CREATE TYPE "public"."normal_balance" AS ENUM('dr', 'cr', 'either');--> statement-breakpoint
CREATE TYPE "public"."payment_status" AS ENUM('draft', 'pending_approval', 'approved', 'posted', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."period_status" AS ENUM('open', 'closed');--> statement-breakpoint
CREATE TYPE "public"."province" AS ENUM('sindh', 'punjab', 'kp', 'balochistan', 'ict', 'gb', 'ajk', 'foreign');--> statement-breakpoint
CREATE TYPE "public"."registration_type" AS ENUM('company', 'aop', 'individual');--> statement-breakpoint
CREATE TYPE "public"."sale_txn_type" AS ENUM('sale', 'exempt', 'advance', 'export');--> statement-breakpoint
CREATE TYPE "public"."supply_kind" AS ENUM('goods', 'service');--> statement-breakpoint
CREATE TYPE "public"."tax_category" AS ENUM('standard', 'reduced', 'zero_rated', 'exempt', 'retail_price', 'special_procedure');--> statement-breakpoint
CREATE TYPE "public"."tax_period_status" AS ENUM('open', 'in_preparation', 'filed', 'locked');--> statement-breakpoint
CREATE TYPE "public"."tax_tag" AS ENUM('st_output', 'st_input', 'st_refundable', 'st_settlement', 'further_tax', 'st_withheld', 'pst_output', 'pst_input', 'pst_reverse_charge', 'wht_payable', 'advance_tax', 'income_tax_payable', 'income_tax_refundable', 'deferred_tax', 'income_tax_expense', 'payroll_statutory');--> statement-breakpoint
CREATE TYPE "public"."tax_type" AS ENUM('sales_tax', 'further_tax', 'extra_tax', 'fed', 'services_tax', 'st_withholding', 'income_tax_wht', 'advance_tax');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('admin', 'accountant', 'approver', 'tax_filer', 'viewer');--> statement-breakpoint
CREATE TYPE "public"."wht_base" AS ENUM('excl_sales_tax', 'incl_sales_tax', 'sales_tax_amount');--> statement-breakpoint
CREATE TYPE "public"."wht_direction" AS ENUM('deducted_by_us', 'deducted_from_us');--> statement-breakpoint
CREATE TABLE "accounts" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"code" varchar(10) NOT NULL,
	"name" text NOT NULL,
	"class" "account_class" NOT NULL,
	"category" text NOT NULL,
	"normal_balance" "normal_balance" NOT NULL,
	"is_tax_account" boolean DEFAULT false NOT NULL,
	"tax_tag" "tax_tag",
	"is_control" boolean DEFAULT false NOT NULL,
	"control_module" varchar(10),
	"is_active" boolean DEFAULT true NOT NULL,
	"notes" text
);
--> statement-breakpoint
CREATE TABLE "ap_bill_lines" (
	"id" serial PRIMARY KEY NOT NULL,
	"bill_id" integer NOT NULL,
	"line_no" integer NOT NULL,
	"item_id" integer,
	"description" text NOT NULL,
	"kind" "supply_kind" NOT NULL,
	"tax_category" "tax_category" NOT NULL,
	"quantity" numeric(18, 4) NOT NULL,
	"unit_price" numeric(18, 4) NOT NULL,
	"retail_price" numeric(18, 2),
	"amount" numeric(18, 2) NOT NULL,
	"account_id" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ap_bills" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"number" varchar(30) NOT NULL,
	"doc_type" "ap_doc_type" DEFAULT 'bill' NOT NULL,
	"vendor_id" integer NOT NULL,
	"bill_date" date NOT NULL,
	"due_date" date NOT NULL,
	"supplier_invoice_no" varchar(60) NOT NULL,
	"supplier_fbr_invoice_no" varchar(60),
	"location_id" integer,
	"department_id" integer,
	"place_of_supply" "province" NOT NULL,
	"original_bill_id" integer,
	"wht_category_id" integer,
	"notes" text,
	"status" "doc_status" DEFAULT 'draft' NOT NULL,
	"subtotal" numeric(18, 2) DEFAULT '0' NOT NULL,
	"tax_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"amount_paid" numeric(18, 2) DEFAULT '0' NOT NULL,
	"vendor_snapshot" jsonb,
	"validation_warnings" jsonb,
	"journal_id" integer,
	"created_by" integer NOT NULL,
	"posted_by" integer,
	"posted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ap_payment_allocations" (
	"id" serial PRIMARY KEY NOT NULL,
	"payment_id" integer NOT NULL,
	"bill_id" integer NOT NULL,
	"amount" numeric(18, 2) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ap_payments" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"number" varchar(30) NOT NULL,
	"vendor_id" integer NOT NULL,
	"payment_date" date NOT NULL,
	"bank_account_id" integer NOT NULL,
	"gross_amount" numeric(18, 2) NOT NULL,
	"wht_amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"net_amount" numeric(18, 2) NOT NULL,
	"instrument_no" varchar(40),
	"status" "payment_status" DEFAULT 'draft' NOT NULL,
	"journal_id" integer,
	"created_by" integer NOT NULL,
	"approved_by" integer,
	"approved_at" timestamp with time zone,
	"posted_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ar_invoice_lines" (
	"id" serial PRIMARY KEY NOT NULL,
	"invoice_id" integer NOT NULL,
	"line_no" integer NOT NULL,
	"item_id" integer,
	"description" text NOT NULL,
	"kind" "supply_kind" NOT NULL,
	"tax_category" "tax_category" NOT NULL,
	"hs_code" varchar(15),
	"uom" varchar(40),
	"quantity" numeric(18, 4) NOT NULL,
	"unit_price" numeric(18, 4) NOT NULL,
	"retail_price" numeric(18, 2),
	"amount" numeric(18, 2) NOT NULL,
	"account_id" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ar_invoices" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"number" varchar(30) NOT NULL,
	"doc_type" "ar_doc_type" DEFAULT 'invoice' NOT NULL,
	"txn_type" "sale_txn_type" DEFAULT 'sale' NOT NULL,
	"customer_id" integer NOT NULL,
	"invoice_date" date NOT NULL,
	"due_date" date NOT NULL,
	"location_id" integer,
	"department_id" integer,
	"place_of_supply" "province" NOT NULL,
	"original_invoice_id" integer,
	"reference" text,
	"notes" text,
	"status" "doc_status" DEFAULT 'draft' NOT NULL,
	"subtotal" numeric(18, 2) DEFAULT '0' NOT NULL,
	"tax_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"amount_paid" numeric(18, 2) DEFAULT '0' NOT NULL,
	"buyer_snapshot" jsonb,
	"einvoice_status" "einvoice_status" DEFAULT 'pending' NOT NULL,
	"fbr_invoice_no" varchar(60),
	"qr_payload" text,
	"journal_id" integer,
	"created_by" integer NOT NULL,
	"posted_by" integer,
	"posted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ar_receipt_allocations" (
	"id" serial PRIMARY KEY NOT NULL,
	"receipt_id" integer NOT NULL,
	"invoice_id" integer NOT NULL,
	"amount" numeric(18, 2) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ar_receipts" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"number" varchar(30) NOT NULL,
	"customer_id" integer NOT NULL,
	"receipt_date" date NOT NULL,
	"bank_account_id" integer NOT NULL,
	"amount_received" numeric(18, 2) NOT NULL,
	"wht_deducted" numeric(18, 2) DEFAULT '0' NOT NULL,
	"st_withheld" numeric(18, 2) DEFAULT '0' NOT NULL,
	"certificate_no" varchar(40),
	"instrument_no" varchar(40),
	"status" "doc_status" DEFAULT 'draft' NOT NULL,
	"journal_id" integer,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"user_id" integer,
	"entity" varchar(40) NOT NULL,
	"entity_id" integer,
	"action" varchar(40) NOT NULL,
	"old_values" jsonb,
	"new_values" jsonb,
	"reason" text,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bank_accounts" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"name" text NOT NULL,
	"bank_name" text,
	"iban" varchar(34),
	"currency" varchar(3) DEFAULT 'PKR' NOT NULL,
	"gl_account_id" integer NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "companies" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" varchar(20) NOT NULL,
	"legal_name" text NOT NULL,
	"ntn" varchar(20),
	"strn" varchar(20),
	"provincial_reg_no" varchar(30),
	"province" "province" DEFAULT 'sindh' NOT NULL,
	"registration_type" "registration_type" DEFAULT 'company' NOT NULL,
	"base_currency" varchar(3) DEFAULT 'PKR' NOT NULL,
	"fiscal_year_start_month" integer DEFAULT 7 NOT NULL,
	"is_st_withholding_agent" boolean DEFAULT true NOT NULL,
	"post_before_einvoice_acceptance" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "companies_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "departments" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"code" varchar(10) NOT NULL,
	"name" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "document_tax_lines" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"doc_type" varchar(20) NOT NULL,
	"doc_id" integer NOT NULL,
	"doc_line_id" integer NOT NULL,
	"tax_code_id" integer NOT NULL,
	"tax_code" varchar(30) NOT NULL,
	"rule_version" integer NOT NULL,
	"tax_type" "tax_type" NOT NULL,
	"jurisdiction" "jurisdiction" NOT NULL,
	"tax_category" "tax_category" NOT NULL,
	"base_amount" numeric(18, 2) NOT NULL,
	"rate" numeric(9, 4) NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"creditable" boolean DEFAULT true NOT NULL,
	"is_reverse_charge" boolean DEFAULT false NOT NULL,
	"account_id" integer NOT NULL,
	"reasons" jsonb
);
--> statement-breakpoint
CREATE TABLE "einvoice_submissions" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"invoice_id" integer NOT NULL,
	"authority" "jurisdiction" NOT NULL,
	"idempotency_key" varchar(80) NOT NULL,
	"request" jsonb NOT NULL,
	"response" jsonb,
	"http_status" integer,
	"outcome" varchar(20) NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "einvoice_submissions_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "fiscal_years" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"code" varchar(10) NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"tax_year" integer NOT NULL,
	"is_closed" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "items" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"code" varchar(30) NOT NULL,
	"name" text NOT NULL,
	"kind" "supply_kind" NOT NULL,
	"hs_code" varchar(15),
	"uom" varchar(40) DEFAULT 'Numbers, pieces, units' NOT NULL,
	"tax_category" "tax_category" DEFAULT 'standard' NOT NULL,
	"tax_code_override" varchar(30),
	"retail_price" numeric(18, 2),
	"exemption_ref" text,
	"revenue_account_id" integer,
	"expense_account_id" integer,
	"default_price" numeric(18, 2),
	"is_active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "journal_lines" (
	"id" serial PRIMARY KEY NOT NULL,
	"journal_id" integer NOT NULL,
	"line_no" integer NOT NULL,
	"account_id" integer NOT NULL,
	"location_id" integer,
	"department_id" integer,
	"debit" numeric(18, 2) DEFAULT '0' NOT NULL,
	"credit" numeric(18, 2) DEFAULT '0' NOT NULL,
	"description" text,
	"party_id" integer,
	"tax_type" "tax_type",
	"jurisdiction" "jurisdiction"
);
--> statement-breakpoint
CREATE TABLE "journals" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"number" varchar(30) NOT NULL,
	"journal_date" date NOT NULL,
	"period_id" integer NOT NULL,
	"source" "journal_source" NOT NULL,
	"source_doc_type" varchar(30),
	"source_doc_id" integer,
	"source_doc_no" varchar(40),
	"description" text NOT NULL,
	"status" "journal_status" DEFAULT 'draft' NOT NULL,
	"auto_reverse_on" date,
	"reversal_of_id" integer,
	"reversed_by_id" integer,
	"created_by" integer NOT NULL,
	"approved_by" integer,
	"approved_at" timestamp with time zone,
	"posted_by" integer,
	"posted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "locations" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"code" varchar(10) NOT NULL,
	"name" text NOT NULL,
	"province" "province" NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "parties" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"code" varchar(20) NOT NULL,
	"legal_name" text NOT NULL,
	"is_customer" boolean DEFAULT false NOT NULL,
	"is_vendor" boolean DEFAULT false NOT NULL,
	"registration_type" "registration_type" NOT NULL,
	"ntn" varchar(20),
	"strn" varchar(20),
	"cnic" varchar(15),
	"provincial_authority" "jurisdiction",
	"provincial_reg_no" varchar(30),
	"province" "province" NOT NULL,
	"is_sales_tax_registered" boolean DEFAULT false NOT NULL,
	"atl_status" "atl_status" DEFAULT 'unknown' NOT NULL,
	"atl_checked_on" date,
	"is_non_resident" boolean DEFAULT false NOT NULL,
	"on_simulated_invoice_register" boolean DEFAULT false NOT NULL,
	"default_wht_category_id" integer,
	"credit_limit" numeric(18, 2),
	"payment_terms_days" integer DEFAULT 30 NOT NULL,
	"email" text,
	"phone" text,
	"address" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "periods" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"fiscal_year_id" integer NOT NULL,
	"code" varchar(7) NOT NULL,
	"name" text NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"status" "period_status" DEFAULT 'open' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sequences" (
	"company_id" integer NOT NULL,
	"key" varchar(30) NOT NULL,
	"prefix" varchar(10) NOT NULL,
	"next_value" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tax_codes" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"code" varchar(30) NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"name" text NOT NULL,
	"jurisdiction" "jurisdiction" NOT NULL,
	"tax_type" "tax_type" NOT NULL,
	"applies_to" "supply_kind" NOT NULL,
	"tax_category" "tax_category" NOT NULL,
	"rate" numeric(9, 4) NOT NULL,
	"input_creditable" boolean DEFAULT true NOT NULL,
	"output_account_id" integer,
	"input_account_id" integer,
	"effective_from" date NOT NULL,
	"effective_to" date,
	"legal_ref" text,
	"is_active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tax_periods" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"period_id" integer NOT NULL,
	"jurisdiction" "jurisdiction" NOT NULL,
	"status" "tax_period_status" DEFAULT 'open' NOT NULL,
	"cpr_no" varchar(40),
	"filed_at" timestamp with time zone,
	"filed_by" integer
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"role" "user_role" NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wht_categories" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"code" varchar(30) NOT NULL,
	"name" text NOT NULL,
	"section" varchar(40) NOT NULL,
	"tax_type" "tax_type" NOT NULL,
	"base" "wht_base" DEFAULT 'excl_sales_tax' NOT NULL,
	"payable_account_id" integer NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wht_rates" (
	"id" serial PRIMARY KEY NOT NULL,
	"category_id" integer NOT NULL,
	"payee_type" "registration_type" NOT NULL,
	"rate_atl" numeric(9, 4) NOT NULL,
	"rate_non_atl" numeric(9, 4) NOT NULL,
	"effective_from" date NOT NULL,
	"effective_to" date,
	"legal_ref" text
);
--> statement-breakpoint
CREATE TABLE "withholding_entries" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"direction" "wht_direction" NOT NULL,
	"party_id" integer NOT NULL,
	"payment_id" integer,
	"receipt_id" integer,
	"bill_id" integer,
	"category_id" integer,
	"tax_type" "tax_type" NOT NULL,
	"section" varchar(40),
	"entry_date" date NOT NULL,
	"period_id" integer NOT NULL,
	"base_amount" numeric(18, 2) NOT NULL,
	"rate" numeric(9, 4),
	"amount" numeric(18, 2) NOT NULL,
	"payee_atl_status" "atl_status",
	"payee_type" "registration_type",
	"certificate_no" varchar(40),
	"challan_no" varchar(40),
	"deposited_on" date,
	"account_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ap_bill_lines" ADD CONSTRAINT "ap_bill_lines_bill_id_ap_bills_id_fk" FOREIGN KEY ("bill_id") REFERENCES "public"."ap_bills"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ap_bill_lines" ADD CONSTRAINT "ap_bill_lines_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ap_bill_lines" ADD CONSTRAINT "ap_bill_lines_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ap_bills" ADD CONSTRAINT "ap_bills_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ap_bills" ADD CONSTRAINT "ap_bills_vendor_id_parties_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."parties"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ap_bills" ADD CONSTRAINT "ap_bills_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ap_bills" ADD CONSTRAINT "ap_bills_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ap_bills" ADD CONSTRAINT "ap_bills_original_bill_id_ap_bills_id_fk" FOREIGN KEY ("original_bill_id") REFERENCES "public"."ap_bills"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ap_bills" ADD CONSTRAINT "ap_bills_wht_category_id_wht_categories_id_fk" FOREIGN KEY ("wht_category_id") REFERENCES "public"."wht_categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ap_bills" ADD CONSTRAINT "ap_bills_journal_id_journals_id_fk" FOREIGN KEY ("journal_id") REFERENCES "public"."journals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ap_bills" ADD CONSTRAINT "ap_bills_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ap_bills" ADD CONSTRAINT "ap_bills_posted_by_users_id_fk" FOREIGN KEY ("posted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ap_payment_allocations" ADD CONSTRAINT "ap_payment_allocations_payment_id_ap_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."ap_payments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ap_payment_allocations" ADD CONSTRAINT "ap_payment_allocations_bill_id_ap_bills_id_fk" FOREIGN KEY ("bill_id") REFERENCES "public"."ap_bills"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ap_payments" ADD CONSTRAINT "ap_payments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ap_payments" ADD CONSTRAINT "ap_payments_vendor_id_parties_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."parties"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ap_payments" ADD CONSTRAINT "ap_payments_bank_account_id_bank_accounts_id_fk" FOREIGN KEY ("bank_account_id") REFERENCES "public"."bank_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ap_payments" ADD CONSTRAINT "ap_payments_journal_id_journals_id_fk" FOREIGN KEY ("journal_id") REFERENCES "public"."journals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ap_payments" ADD CONSTRAINT "ap_payments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ap_payments" ADD CONSTRAINT "ap_payments_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ap_payments" ADD CONSTRAINT "ap_payments_posted_by_users_id_fk" FOREIGN KEY ("posted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ar_invoice_lines" ADD CONSTRAINT "ar_invoice_lines_invoice_id_ar_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."ar_invoices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ar_invoice_lines" ADD CONSTRAINT "ar_invoice_lines_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ar_invoice_lines" ADD CONSTRAINT "ar_invoice_lines_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ar_invoices" ADD CONSTRAINT "ar_invoices_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ar_invoices" ADD CONSTRAINT "ar_invoices_customer_id_parties_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."parties"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ar_invoices" ADD CONSTRAINT "ar_invoices_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ar_invoices" ADD CONSTRAINT "ar_invoices_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ar_invoices" ADD CONSTRAINT "ar_invoices_original_invoice_id_ar_invoices_id_fk" FOREIGN KEY ("original_invoice_id") REFERENCES "public"."ar_invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ar_invoices" ADD CONSTRAINT "ar_invoices_journal_id_journals_id_fk" FOREIGN KEY ("journal_id") REFERENCES "public"."journals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ar_invoices" ADD CONSTRAINT "ar_invoices_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ar_invoices" ADD CONSTRAINT "ar_invoices_posted_by_users_id_fk" FOREIGN KEY ("posted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ar_receipt_allocations" ADD CONSTRAINT "ar_receipt_allocations_receipt_id_ar_receipts_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."ar_receipts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ar_receipt_allocations" ADD CONSTRAINT "ar_receipt_allocations_invoice_id_ar_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."ar_invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ar_receipts" ADD CONSTRAINT "ar_receipts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ar_receipts" ADD CONSTRAINT "ar_receipts_customer_id_parties_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."parties"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ar_receipts" ADD CONSTRAINT "ar_receipts_bank_account_id_bank_accounts_id_fk" FOREIGN KEY ("bank_account_id") REFERENCES "public"."bank_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ar_receipts" ADD CONSTRAINT "ar_receipts_journal_id_journals_id_fk" FOREIGN KEY ("journal_id") REFERENCES "public"."journals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ar_receipts" ADD CONSTRAINT "ar_receipts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_accounts" ADD CONSTRAINT "bank_accounts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_accounts" ADD CONSTRAINT "bank_accounts_gl_account_id_accounts_id_fk" FOREIGN KEY ("gl_account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "departments" ADD CONSTRAINT "departments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_tax_lines" ADD CONSTRAINT "document_tax_lines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_tax_lines" ADD CONSTRAINT "document_tax_lines_tax_code_id_tax_codes_id_fk" FOREIGN KEY ("tax_code_id") REFERENCES "public"."tax_codes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_tax_lines" ADD CONSTRAINT "document_tax_lines_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "einvoice_submissions" ADD CONSTRAINT "einvoice_submissions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "einvoice_submissions" ADD CONSTRAINT "einvoice_submissions_invoice_id_ar_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."ar_invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_years" ADD CONSTRAINT "fiscal_years_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_revenue_account_id_accounts_id_fk" FOREIGN KEY ("revenue_account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_expense_account_id_accounts_id_fk" FOREIGN KEY ("expense_account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_journal_id_journals_id_fk" FOREIGN KEY ("journal_id") REFERENCES "public"."journals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_party_id_parties_id_fk" FOREIGN KEY ("party_id") REFERENCES "public"."parties"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journals" ADD CONSTRAINT "journals_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journals" ADD CONSTRAINT "journals_period_id_periods_id_fk" FOREIGN KEY ("period_id") REFERENCES "public"."periods"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journals" ADD CONSTRAINT "journals_reversal_of_id_journals_id_fk" FOREIGN KEY ("reversal_of_id") REFERENCES "public"."journals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journals" ADD CONSTRAINT "journals_reversed_by_id_journals_id_fk" FOREIGN KEY ("reversed_by_id") REFERENCES "public"."journals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journals" ADD CONSTRAINT "journals_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journals" ADD CONSTRAINT "journals_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journals" ADD CONSTRAINT "journals_posted_by_users_id_fk" FOREIGN KEY ("posted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "locations" ADD CONSTRAINT "locations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "parties" ADD CONSTRAINT "parties_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "parties" ADD CONSTRAINT "parties_default_wht_category_id_wht_categories_id_fk" FOREIGN KEY ("default_wht_category_id") REFERENCES "public"."wht_categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "periods" ADD CONSTRAINT "periods_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "periods" ADD CONSTRAINT "periods_fiscal_year_id_fiscal_years_id_fk" FOREIGN KEY ("fiscal_year_id") REFERENCES "public"."fiscal_years"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sequences" ADD CONSTRAINT "sequences_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_codes" ADD CONSTRAINT "tax_codes_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_codes" ADD CONSTRAINT "tax_codes_output_account_id_accounts_id_fk" FOREIGN KEY ("output_account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_codes" ADD CONSTRAINT "tax_codes_input_account_id_accounts_id_fk" FOREIGN KEY ("input_account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_periods" ADD CONSTRAINT "tax_periods_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_periods" ADD CONSTRAINT "tax_periods_period_id_periods_id_fk" FOREIGN KEY ("period_id") REFERENCES "public"."periods"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_periods" ADD CONSTRAINT "tax_periods_filed_by_users_id_fk" FOREIGN KEY ("filed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wht_categories" ADD CONSTRAINT "wht_categories_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wht_categories" ADD CONSTRAINT "wht_categories_payable_account_id_accounts_id_fk" FOREIGN KEY ("payable_account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wht_rates" ADD CONSTRAINT "wht_rates_category_id_wht_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."wht_categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "withholding_entries" ADD CONSTRAINT "withholding_entries_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "withholding_entries" ADD CONSTRAINT "withholding_entries_party_id_parties_id_fk" FOREIGN KEY ("party_id") REFERENCES "public"."parties"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "withholding_entries" ADD CONSTRAINT "withholding_entries_payment_id_ap_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."ap_payments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "withholding_entries" ADD CONSTRAINT "withholding_entries_receipt_id_ar_receipts_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."ar_receipts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "withholding_entries" ADD CONSTRAINT "withholding_entries_bill_id_ap_bills_id_fk" FOREIGN KEY ("bill_id") REFERENCES "public"."ap_bills"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "withholding_entries" ADD CONSTRAINT "withholding_entries_category_id_wht_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."wht_categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "withholding_entries" ADD CONSTRAINT "withholding_entries_period_id_periods_id_fk" FOREIGN KEY ("period_id") REFERENCES "public"."periods"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "withholding_entries" ADD CONSTRAINT "withholding_entries_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "accounts_company_code" ON "accounts" USING btree ("company_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "ap_bills_company_number" ON "ap_bills" USING btree ("company_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "ap_bills_supplier_invoice" ON "ap_bills" USING btree ("company_id","vendor_id","supplier_invoice_no","doc_type");--> statement-breakpoint
CREATE UNIQUE INDEX "ap_payments_company_number" ON "ap_payments" USING btree ("company_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "ar_invoices_company_number" ON "ar_invoices" USING btree ("company_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "ar_receipts_company_number" ON "ar_receipts" USING btree ("company_id","number");--> statement-breakpoint
CREATE INDEX "audit_entity" ON "audit_log" USING btree ("company_id","entity","entity_id");--> statement-breakpoint
CREATE UNIQUE INDEX "departments_company_code" ON "departments" USING btree ("company_id","code");--> statement-breakpoint
CREATE INDEX "doc_tax_lines_doc" ON "document_tax_lines" USING btree ("company_id","doc_type","doc_id");--> statement-breakpoint
CREATE UNIQUE INDEX "fiscal_years_company_code" ON "fiscal_years" USING btree ("company_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "items_company_code" ON "items" USING btree ("company_id","code");--> statement-breakpoint
CREATE INDEX "journal_lines_journal" ON "journal_lines" USING btree ("journal_id");--> statement-breakpoint
CREATE INDEX "journal_lines_account" ON "journal_lines" USING btree ("account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "journals_company_number" ON "journals" USING btree ("company_id","number");--> statement-breakpoint
CREATE INDEX "journals_period" ON "journals" USING btree ("company_id","period_id","status");--> statement-breakpoint
CREATE INDEX "journals_source" ON "journals" USING btree ("company_id","source_doc_type","source_doc_id");--> statement-breakpoint
CREATE UNIQUE INDEX "locations_company_code" ON "locations" USING btree ("company_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "parties_company_code" ON "parties" USING btree ("company_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "periods_company_code" ON "periods" USING btree ("company_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "sequences_pk" ON "sequences" USING btree ("company_id","key");--> statement-breakpoint
CREATE UNIQUE INDEX "tax_codes_version" ON "tax_codes" USING btree ("company_id","code","version");--> statement-breakpoint
CREATE UNIQUE INDEX "tax_periods_unique" ON "tax_periods" USING btree ("company_id","period_id","jurisdiction");--> statement-breakpoint
CREATE UNIQUE INDEX "users_company_email" ON "users" USING btree ("company_id","email");--> statement-breakpoint
CREATE UNIQUE INDEX "wht_categories_company_code" ON "wht_categories" USING btree ("company_id","code");--> statement-breakpoint
CREATE INDEX "wht_entries_period" ON "withholding_entries" USING btree ("company_id","period_id","direction");