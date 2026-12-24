ALTER TYPE "public"."depr_method" ADD VALUE 'double_declining';--> statement-breakpoint
ALTER TYPE "public"."depr_method" ADD VALUE 'sum_of_years';--> statement-breakpoint
ALTER TYPE "public"."depr_method" ADD VALUE 'units';--> statement-breakpoint
ALTER TYPE "public"."journal_source" ADD VALUE 'alloc';--> statement-breakpoint
ALTER TYPE "public"."journal_source" ADD VALUE 'jv';--> statement-breakpoint
ALTER TYPE "public"."journal_source" ADD VALUE 'hub';--> statement-breakpoint
ALTER TYPE "public"."journal_source" ADD VALUE 'revenue';--> statement-breakpoint
CREATE TABLE "allocation_rules" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"name" text NOT NULL,
	"source_department_id" integer NOT NULL,
	"account_from" varchar(10) NOT NULL,
	"account_to" varchar(10) NOT NULL,
	"basis" varchar(12) DEFAULT 'percent' NOT NULL,
	"driver" text,
	"targets" jsonb NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "allocation_runs" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"rule_id" integer NOT NULL,
	"period_id" integer NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"journal_id" integer NOT NULL,
	"reversed_on" date,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "api_calls" (
	"id" serial PRIMARY KEY NOT NULL,
	"key_id" integer NOT NULL,
	"method" varchar(6) NOT NULL,
	"path" text NOT NULL,
	"status" integer NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "api_keys" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"name" text NOT NULL,
	"key_hash" varchar(64) NOT NULL,
	"prefix" varchar(12) NOT NULL,
	"can_write" boolean DEFAULT false NOT NULL,
	"expires_on" date,
	"revoked_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "api_keys_key_hash_unique" UNIQUE("key_hash")
);
--> statement-breakpoint
CREATE TABLE "approval_delegations" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"from_user_id" integer NOT NULL,
	"to_user_id" integer NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"reason" text NOT NULL,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "approval_rules" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"document" varchar(20) NOT NULL,
	"kind" varchar(8) NOT NULL,
	"level" integer DEFAULT 1 NOT NULL,
	"amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"department_id" integer,
	"user_id" integer,
	"sla_days" integer,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "approval_steps" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"document" varchar(20) NOT NULL,
	"document_id" integer NOT NULL,
	"level" integer NOT NULL,
	"user_id" integer NOT NULL,
	"on_behalf_of" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ar_advance_uses" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"receipt_id" integer NOT NULL,
	"kind" varchar(8) NOT NULL,
	"use_date" date NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"invoice_id" integer,
	"journal_id" integer,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_engagements" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"number" varchar(30) NOT NULL,
	"title" text NOT NULL,
	"kind" varchar(10) NOT NULL,
	"scope" text NOT NULL,
	"lead_auditor" text NOT NULL,
	"from_date" date NOT NULL,
	"to_date" date NOT NULL,
	"due_date" date,
	"status" varchar(12) DEFAULT 'planned' NOT NULL,
	"conclusion" text,
	"closed_on" date,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"engagement_id" integer NOT NULL,
	"kind" varchar(10) NOT NULL,
	"title" text NOT NULL,
	"detail" text,
	"risk" varchar(8),
	"recommendation" text,
	"assigned_to" text,
	"due_date" date,
	"response" text,
	"action" text,
	"action_due" date,
	"status" varchar(12) DEFAULT 'open' NOT NULL,
	"done_by" integer,
	"done_on" date,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bom_lines" (
	"id" serial PRIMARY KEY NOT NULL,
	"bom_id" integer NOT NULL,
	"item_id" integer NOT NULL,
	"quantity" numeric(18, 4) NOT NULL,
	"scrap_percent" numeric(9, 4) DEFAULT '0' NOT NULL,
	"standard_cost" numeric(18, 4) DEFAULT '0' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "boms" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"item_id" integer NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"output_qty" numeric(18, 4) DEFAULT '1' NOT NULL,
	"labour_hours" numeric(18, 4) DEFAULT '0' NOT NULL,
	"labour_rate" numeric(18, 2) DEFAULT '0' NOT NULL,
	"overhead_rate" numeric(18, 2) DEFAULT '0' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cons_adjustments" (
	"id" serial PRIMARY KEY NOT NULL,
	"run_id" integer NOT NULL,
	"description" text NOT NULL,
	"lines" jsonb NOT NULL,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cons_entities" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"code" varchar(20) NOT NULL,
	"name" text NOT NULL,
	"ownership" numeric(9, 4) NOT NULL,
	"method" varchar(10) DEFAULT 'full' NOT NULL,
	"currency" varchar(3) DEFAULT 'PKR' NOT NULL,
	"acquired_on" date NOT NULL,
	"investment_cost" numeric(18, 2) DEFAULT '0' NOT NULL,
	"investment_account_id" integer,
	"net_assets_acquired" numeric(18, 2) DEFAULT '0' NOT NULL,
	"account_map" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cons_packs" (
	"id" serial PRIMARY KEY NOT NULL,
	"run_id" integer NOT NULL,
	"entity_id" integer NOT NULL,
	"closing_rate" numeric(18, 6) DEFAULT '1' NOT NULL,
	"average_rate" numeric(18, 6) DEFAULT '1' NOT NULL,
	"equity_rate" numeric(18, 6) DEFAULT '1' NOT NULL,
	"balances" jsonb NOT NULL,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cons_runs" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"number" varchar(30) NOT NULL,
	"from_date" date NOT NULL,
	"as_of" date NOT NULL,
	"status" varchar(12) DEFAULT 'draft' NOT NULL,
	"result" jsonb,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"approved_by" integer,
	"approved_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "fa_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"asset_id" integer NOT NULL,
	"kind" varchar(12) NOT NULL,
	"event_date" date NOT NULL,
	"cost_change" numeric(18, 2) DEFAULT '0' NOT NULL,
	"depr_change" numeric(18, 2) DEFAULT '0' NOT NULL,
	"surplus_change" numeric(18, 2) DEFAULT '0' NOT NULL,
	"loss_change" numeric(18, 2) DEFAULT '0' NOT NULL,
	"note" text,
	"journal_id" integer,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "fa_usage" (
	"id" serial PRIMARY KEY NOT NULL,
	"asset_id" integer NOT NULL,
	"period_id" integer NOT NULL,
	"units" numeric(18, 4) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hub_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"event_type" varchar(40) NOT NULL,
	"reference" varchar(60) NOT NULL,
	"event_date" date NOT NULL,
	"source" varchar(40) NOT NULL,
	"data" jsonb NOT NULL,
	"status" varchar(10) DEFAULT 'new' NOT NULL,
	"error" text,
	"journal_id" integer,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hub_rules" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"event_type" varchar(40) NOT NULL,
	"description" text NOT NULL,
	"lines" jsonb NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "joint_ventures" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"code" varchar(20) NOT NULL,
	"name" text NOT NULL,
	"project_id" integer NOT NULL,
	"agreement_ref" text,
	"start_date" date NOT NULL,
	"end_date" date,
	"status" varchar(12) DEFAULT 'active' NOT NULL,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "jv_entries" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"jv_id" integer NOT NULL,
	"number" varchar(30) NOT NULL,
	"kind" varchar(12) NOT NULL,
	"entry_date" date NOT NULL,
	"party_id" integer,
	"amount" numeric(18, 2) NOT NULL,
	"detail" jsonb,
	"journal_id" integer,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "jv_partners" (
	"id" serial PRIMARY KEY NOT NULL,
	"jv_id" integer NOT NULL,
	"party_id" integer NOT NULL,
	"share" numeric(9, 4) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "plan_scenarios" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"name" text NOT NULL,
	"kind" varchar(10) NOT NULL,
	"start_date" date NOT NULL,
	"months" integer DEFAULT 12 NOT NULL,
	"drivers" jsonb NOT NULL,
	"note" text,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "project_budgets" (
	"id" serial PRIMARY KEY NOT NULL,
	"project_id" integer NOT NULL,
	"account_id" integer NOT NULL,
	"amount" numeric(18, 2) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "project_tasks" (
	"id" serial PRIMARY KEY NOT NULL,
	"project_id" integer NOT NULL,
	"name" text NOT NULL,
	"due_date" date,
	"progress" numeric(9, 4) DEFAULT '0' NOT NULL,
	"bill_amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"invoice_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "projects" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"code" varchar(20) NOT NULL,
	"name" text NOT NULL,
	"customer_id" integer,
	"manager" text,
	"department_id" integer,
	"start_date" date NOT NULL,
	"end_date" date,
	"contract_value" numeric(18, 2) DEFAULT '0' NOT NULL,
	"forecast_cost" numeric(18, 2),
	"status" varchar(12) DEFAULT 'active' NOT NULL,
	"closed_on" date,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "recurring_invoices" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"name" text NOT NULL,
	"customer_id" integer NOT NULL,
	"location_id" integer,
	"project_id" integer,
	"frequency" varchar(10) NOT NULL,
	"next_date" date NOT NULL,
	"end_date" date,
	"lines" jsonb NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "register_records" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"register" varchar(30) NOT NULL,
	"title" text NOT NULL,
	"due_date" date,
	"amount" numeric(18, 2),
	"status" varchar(20) NOT NULL,
	"data" jsonb NOT NULL,
	"approved_by" integer,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rev_contracts" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"number" varchar(30) NOT NULL,
	"name" text NOT NULL,
	"customer_id" integer NOT NULL,
	"project_id" integer,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"price" numeric(18, 2) NOT NULL,
	"status" varchar(12) DEFAULT 'active' NOT NULL,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rev_entries" (
	"id" serial PRIMARY KEY NOT NULL,
	"contract_id" integer NOT NULL,
	"kind" varchar(12) NOT NULL,
	"entry_date" date NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"detail" jsonb,
	"journal_id" integer,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rev_obligations" (
	"id" serial PRIMARY KEY NOT NULL,
	"contract_id" integer NOT NULL,
	"description" text NOT NULL,
	"method" varchar(10) NOT NULL,
	"standalone_price" numeric(18, 2) NOT NULL,
	"allocated" numeric(18, 2) NOT NULL,
	"revenue_account_id" integer NOT NULL,
	"start_date" date,
	"end_date" date,
	"progress" numeric(9, 4) DEFAULT '0' NOT NULL,
	"recognised" numeric(18, 2) DEFAULT '0' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "saved_reports" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"name" text NOT NULL,
	"definition" jsonb NOT NULL,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "timesheets" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"project_id" integer NOT NULL,
	"task_id" integer,
	"work_date" date NOT NULL,
	"person" text NOT NULL,
	"hours" numeric(6, 2) NOT NULL,
	"cost_rate" numeric(18, 2) DEFAULT '0' NOT NULL,
	"billable" boolean DEFAULT true NOT NULL,
	"note" text,
	"status" varchar(12) DEFAULT 'submitted' NOT NULL,
	"approved_by" integer,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "work_order_entries" (
	"id" serial PRIMARY KEY NOT NULL,
	"work_order_id" integer NOT NULL,
	"kind" varchar(10) NOT NULL,
	"entry_date" date NOT NULL,
	"item_id" integer,
	"quantity" numeric(18, 4) DEFAULT '0' NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"labour" numeric(18, 2) DEFAULT '0' NOT NULL,
	"overhead" numeric(18, 2) DEFAULT '0' NOT NULL,
	"journal_id" integer,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "work_orders" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"number" varchar(30) NOT NULL,
	"bom_id" integer NOT NULL,
	"item_id" integer NOT NULL,
	"location_id" integer NOT NULL,
	"order_date" date NOT NULL,
	"due_date" date,
	"planned_qty" numeric(18, 4) NOT NULL,
	"produced_qty" numeric(18, 4) DEFAULT '0' NOT NULL,
	"scrapped_qty" numeric(18, 4) DEFAULT '0' NOT NULL,
	"status" varchar(12) DEFAULT 'open' NOT NULL,
	"completed_on" date,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "cost_behaviour" varchar(8);--> statement-breakpoint
ALTER TABLE "ap_bills" ADD COLUMN "project_id" integer;--> statement-breakpoint
ALTER TABLE "ap_payments" ADD COLUMN "reversed_on" date;--> statement-breakpoint
ALTER TABLE "ar_invoices" ADD COLUMN "project_id" integer;--> statement-breakpoint
ALTER TABLE "ar_receipts" ADD COLUMN "reversed_on" date;--> statement-breakpoint
ALTER TABLE "departments" ADD COLUMN "kind" varchar(8) DEFAULT 'cost' NOT NULL;--> statement-breakpoint
ALTER TABLE "departments" ADD COLUMN "parent_id" integer;--> statement-breakpoint
ALTER TABLE "expense_claims" ADD COLUMN "project_id" integer;--> statement-breakpoint
ALTER TABLE "fixed_assets" ADD COLUMN "units_total" numeric(18, 4);--> statement-breakpoint
ALTER TABLE "fixed_assets" ADD COLUMN "rebase_nbv" numeric(18, 2);--> statement-breakpoint
ALTER TABLE "fixed_assets" ADD COLUMN "rebase_months" integer;--> statement-breakpoint
ALTER TABLE "journal_lines" ADD COLUMN "project_id" integer;--> statement-breakpoint
ALTER TABLE "allocation_rules" ADD CONSTRAINT "allocation_rules_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "allocation_rules" ADD CONSTRAINT "allocation_rules_source_department_id_departments_id_fk" FOREIGN KEY ("source_department_id") REFERENCES "public"."departments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "allocation_rules" ADD CONSTRAINT "allocation_rules_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "allocation_runs" ADD CONSTRAINT "allocation_runs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "allocation_runs" ADD CONSTRAINT "allocation_runs_rule_id_allocation_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."allocation_rules"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "allocation_runs" ADD CONSTRAINT "allocation_runs_period_id_periods_id_fk" FOREIGN KEY ("period_id") REFERENCES "public"."periods"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "allocation_runs" ADD CONSTRAINT "allocation_runs_journal_id_journals_id_fk" FOREIGN KEY ("journal_id") REFERENCES "public"."journals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "allocation_runs" ADD CONSTRAINT "allocation_runs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_calls" ADD CONSTRAINT "api_calls_key_id_api_keys_id_fk" FOREIGN KEY ("key_id") REFERENCES "public"."api_keys"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_delegations" ADD CONSTRAINT "approval_delegations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_delegations" ADD CONSTRAINT "approval_delegations_from_user_id_users_id_fk" FOREIGN KEY ("from_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_delegations" ADD CONSTRAINT "approval_delegations_to_user_id_users_id_fk" FOREIGN KEY ("to_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_delegations" ADD CONSTRAINT "approval_delegations_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_rules" ADD CONSTRAINT "approval_rules_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_rules" ADD CONSTRAINT "approval_rules_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_rules" ADD CONSTRAINT "approval_rules_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_rules" ADD CONSTRAINT "approval_rules_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_steps" ADD CONSTRAINT "approval_steps_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_steps" ADD CONSTRAINT "approval_steps_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_steps" ADD CONSTRAINT "approval_steps_on_behalf_of_users_id_fk" FOREIGN KEY ("on_behalf_of") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ar_advance_uses" ADD CONSTRAINT "ar_advance_uses_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ar_advance_uses" ADD CONSTRAINT "ar_advance_uses_receipt_id_ar_receipts_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."ar_receipts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ar_advance_uses" ADD CONSTRAINT "ar_advance_uses_invoice_id_ar_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."ar_invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ar_advance_uses" ADD CONSTRAINT "ar_advance_uses_journal_id_journals_id_fk" FOREIGN KEY ("journal_id") REFERENCES "public"."journals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ar_advance_uses" ADD CONSTRAINT "ar_advance_uses_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_engagements" ADD CONSTRAINT "audit_engagements_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_engagements" ADD CONSTRAINT "audit_engagements_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_items" ADD CONSTRAINT "audit_items_engagement_id_audit_engagements_id_fk" FOREIGN KEY ("engagement_id") REFERENCES "public"."audit_engagements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_items" ADD CONSTRAINT "audit_items_done_by_users_id_fk" FOREIGN KEY ("done_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_items" ADD CONSTRAINT "audit_items_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bom_lines" ADD CONSTRAINT "bom_lines_bom_id_boms_id_fk" FOREIGN KEY ("bom_id") REFERENCES "public"."boms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bom_lines" ADD CONSTRAINT "bom_lines_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boms" ADD CONSTRAINT "boms_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boms" ADD CONSTRAINT "boms_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boms" ADD CONSTRAINT "boms_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cons_adjustments" ADD CONSTRAINT "cons_adjustments_run_id_cons_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."cons_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cons_adjustments" ADD CONSTRAINT "cons_adjustments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cons_entities" ADD CONSTRAINT "cons_entities_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cons_entities" ADD CONSTRAINT "cons_entities_investment_account_id_accounts_id_fk" FOREIGN KEY ("investment_account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cons_entities" ADD CONSTRAINT "cons_entities_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cons_packs" ADD CONSTRAINT "cons_packs_run_id_cons_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."cons_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cons_packs" ADD CONSTRAINT "cons_packs_entity_id_cons_entities_id_fk" FOREIGN KEY ("entity_id") REFERENCES "public"."cons_entities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cons_packs" ADD CONSTRAINT "cons_packs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cons_runs" ADD CONSTRAINT "cons_runs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cons_runs" ADD CONSTRAINT "cons_runs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cons_runs" ADD CONSTRAINT "cons_runs_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fa_events" ADD CONSTRAINT "fa_events_asset_id_fixed_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."fixed_assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fa_events" ADD CONSTRAINT "fa_events_journal_id_journals_id_fk" FOREIGN KEY ("journal_id") REFERENCES "public"."journals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fa_events" ADD CONSTRAINT "fa_events_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fa_usage" ADD CONSTRAINT "fa_usage_asset_id_fixed_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."fixed_assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fa_usage" ADD CONSTRAINT "fa_usage_period_id_periods_id_fk" FOREIGN KEY ("period_id") REFERENCES "public"."periods"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hub_events" ADD CONSTRAINT "hub_events_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hub_events" ADD CONSTRAINT "hub_events_journal_id_journals_id_fk" FOREIGN KEY ("journal_id") REFERENCES "public"."journals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hub_events" ADD CONSTRAINT "hub_events_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hub_rules" ADD CONSTRAINT "hub_rules_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hub_rules" ADD CONSTRAINT "hub_rules_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "joint_ventures" ADD CONSTRAINT "joint_ventures_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "joint_ventures" ADD CONSTRAINT "joint_ventures_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "joint_ventures" ADD CONSTRAINT "joint_ventures_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jv_entries" ADD CONSTRAINT "jv_entries_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jv_entries" ADD CONSTRAINT "jv_entries_jv_id_joint_ventures_id_fk" FOREIGN KEY ("jv_id") REFERENCES "public"."joint_ventures"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jv_entries" ADD CONSTRAINT "jv_entries_party_id_parties_id_fk" FOREIGN KEY ("party_id") REFERENCES "public"."parties"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jv_entries" ADD CONSTRAINT "jv_entries_journal_id_journals_id_fk" FOREIGN KEY ("journal_id") REFERENCES "public"."journals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jv_entries" ADD CONSTRAINT "jv_entries_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jv_partners" ADD CONSTRAINT "jv_partners_jv_id_joint_ventures_id_fk" FOREIGN KEY ("jv_id") REFERENCES "public"."joint_ventures"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jv_partners" ADD CONSTRAINT "jv_partners_party_id_parties_id_fk" FOREIGN KEY ("party_id") REFERENCES "public"."parties"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_scenarios" ADD CONSTRAINT "plan_scenarios_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_scenarios" ADD CONSTRAINT "plan_scenarios_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_budgets" ADD CONSTRAINT "project_budgets_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_budgets" ADD CONSTRAINT "project_budgets_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_tasks" ADD CONSTRAINT "project_tasks_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_tasks" ADD CONSTRAINT "project_tasks_invoice_id_ar_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."ar_invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_customer_id_parties_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."parties"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recurring_invoices" ADD CONSTRAINT "recurring_invoices_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recurring_invoices" ADD CONSTRAINT "recurring_invoices_customer_id_parties_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."parties"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recurring_invoices" ADD CONSTRAINT "recurring_invoices_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recurring_invoices" ADD CONSTRAINT "recurring_invoices_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recurring_invoices" ADD CONSTRAINT "recurring_invoices_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "register_records" ADD CONSTRAINT "register_records_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "register_records" ADD CONSTRAINT "register_records_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "register_records" ADD CONSTRAINT "register_records_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rev_contracts" ADD CONSTRAINT "rev_contracts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rev_contracts" ADD CONSTRAINT "rev_contracts_customer_id_parties_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."parties"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rev_contracts" ADD CONSTRAINT "rev_contracts_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rev_contracts" ADD CONSTRAINT "rev_contracts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rev_entries" ADD CONSTRAINT "rev_entries_contract_id_rev_contracts_id_fk" FOREIGN KEY ("contract_id") REFERENCES "public"."rev_contracts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rev_entries" ADD CONSTRAINT "rev_entries_journal_id_journals_id_fk" FOREIGN KEY ("journal_id") REFERENCES "public"."journals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rev_entries" ADD CONSTRAINT "rev_entries_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rev_obligations" ADD CONSTRAINT "rev_obligations_contract_id_rev_contracts_id_fk" FOREIGN KEY ("contract_id") REFERENCES "public"."rev_contracts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rev_obligations" ADD CONSTRAINT "rev_obligations_revenue_account_id_accounts_id_fk" FOREIGN KEY ("revenue_account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_reports" ADD CONSTRAINT "saved_reports_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_reports" ADD CONSTRAINT "saved_reports_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timesheets" ADD CONSTRAINT "timesheets_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timesheets" ADD CONSTRAINT "timesheets_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timesheets" ADD CONSTRAINT "timesheets_task_id_project_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."project_tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timesheets" ADD CONSTRAINT "timesheets_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timesheets" ADD CONSTRAINT "timesheets_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_order_entries" ADD CONSTRAINT "work_order_entries_work_order_id_work_orders_id_fk" FOREIGN KEY ("work_order_id") REFERENCES "public"."work_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_order_entries" ADD CONSTRAINT "work_order_entries_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_order_entries" ADD CONSTRAINT "work_order_entries_journal_id_journals_id_fk" FOREIGN KEY ("journal_id") REFERENCES "public"."journals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_order_entries" ADD CONSTRAINT "work_order_entries_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_bom_id_boms_id_fk" FOREIGN KEY ("bom_id") REFERENCES "public"."boms"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "allocation_rules_name" ON "allocation_rules" USING btree ("company_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "allocation_runs_once" ON "allocation_runs" USING btree ("rule_id","period_id") WHERE reversed_on is null;--> statement-breakpoint
CREATE INDEX "api_calls_key" ON "api_calls" USING btree ("key_id","at");--> statement-breakpoint
CREATE INDEX "approval_rules_document" ON "approval_rules" USING btree ("company_id","document");--> statement-breakpoint
CREATE UNIQUE INDEX "approval_steps_level" ON "approval_steps" USING btree ("company_id","document","document_id","level");--> statement-breakpoint
CREATE INDEX "ar_advance_uses_receipt" ON "ar_advance_uses" USING btree ("receipt_id");--> statement-breakpoint
CREATE UNIQUE INDEX "audit_engagements_number" ON "audit_engagements" USING btree ("company_id","number");--> statement-breakpoint
CREATE INDEX "audit_items_engagement" ON "audit_items" USING btree ("engagement_id","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "boms_version" ON "boms" USING btree ("company_id","item_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "cons_entities_code" ON "cons_entities" USING btree ("company_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "cons_packs_entity" ON "cons_packs" USING btree ("run_id","entity_id");--> statement-breakpoint
CREATE UNIQUE INDEX "cons_runs_number" ON "cons_runs" USING btree ("company_id","number");--> statement-breakpoint
CREATE INDEX "fa_events_asset" ON "fa_events" USING btree ("asset_id");--> statement-breakpoint
CREATE UNIQUE INDEX "fa_usage_period" ON "fa_usage" USING btree ("asset_id","period_id");--> statement-breakpoint
CREATE UNIQUE INDEX "hub_events_reference" ON "hub_events" USING btree ("company_id","event_type","reference");--> statement-breakpoint
CREATE INDEX "hub_events_status" ON "hub_events" USING btree ("company_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "hub_rules_type" ON "hub_rules" USING btree ("company_id","event_type");--> statement-breakpoint
CREATE UNIQUE INDEX "joint_ventures_code" ON "joint_ventures" USING btree ("company_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "joint_ventures_project" ON "joint_ventures" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "jv_entries_jv" ON "jv_entries" USING btree ("jv_id");--> statement-breakpoint
CREATE UNIQUE INDEX "jv_partners_party" ON "jv_partners" USING btree ("jv_id","party_id");--> statement-breakpoint
CREATE UNIQUE INDEX "plan_scenarios_name" ON "plan_scenarios" USING btree ("company_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "project_budgets_account" ON "project_budgets" USING btree ("project_id","account_id");--> statement-breakpoint
CREATE INDEX "project_tasks_project" ON "project_tasks" USING btree ("project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "projects_code" ON "projects" USING btree ("company_id","code");--> statement-breakpoint
CREATE INDEX "register_records_list" ON "register_records" USING btree ("company_id","register","status");--> statement-breakpoint
CREATE INDEX "register_records_due" ON "register_records" USING btree ("company_id","due_date");--> statement-breakpoint
CREATE UNIQUE INDEX "rev_contracts_number" ON "rev_contracts" USING btree ("company_id","number");--> statement-breakpoint
CREATE INDEX "rev_entries_contract" ON "rev_entries" USING btree ("contract_id");--> statement-breakpoint
CREATE UNIQUE INDEX "saved_reports_name" ON "saved_reports" USING btree ("company_id","name");--> statement-breakpoint
CREATE INDEX "timesheets_project" ON "timesheets" USING btree ("project_id","work_date");--> statement-breakpoint
CREATE INDEX "work_order_entries_order" ON "work_order_entries" USING btree ("work_order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "work_orders_number" ON "work_orders" USING btree ("company_id","number");--> statement-breakpoint
ALTER TABLE "ap_bills" ADD CONSTRAINT "ap_bills_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ar_invoices" ADD CONSTRAINT "ar_invoices_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "departments" ADD CONSTRAINT "departments_parent_id_departments_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."departments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_claims" ADD CONSTRAINT "expense_claims_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "journal_lines_project" ON "journal_lines" USING btree ("project_id");--> statement-breakpoint
-- New menus go to administrators only. They choose who else gets them, in User access.
INSERT INTO "user_responsibilities" ("user_id", "code") SELECT u."id", v.code FROM "users" u CROSS JOIN (VALUES ('PRJ_MGR'), ('COST_MGR'), ('GRP_FIN'), ('AUD_MGR')) AS v(code) WHERE u."role" = 'admin' ON CONFLICT DO NOTHING;