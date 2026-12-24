ALTER TYPE "public"."journal_source" ADD VALUE 'payroll';--> statement-breakpoint
CREATE TABLE "employee_salaries" (
	"id" serial PRIMARY KEY NOT NULL,
	"employee_id" integer NOT NULL,
	"effective_from" date NOT NULL,
	"basic" numeric(18, 2) NOT NULL,
	"items" jsonb NOT NULL,
	"reason" text,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "employees" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"code" varchar(20) NOT NULL,
	"name" text NOT NULL,
	"cnic" varchar(15),
	"designation" text,
	"department_id" integer,
	"location_id" integer,
	"join_date" date NOT NULL,
	"leave_date" date,
	"bank_name" text,
	"iban" varchar(24),
	"eobi" boolean DEFAULT false NOT NULL,
	"eobi_no" varchar(30),
	"sessi" boolean DEFAULT false NOT NULL,
	"pf_employee" numeric(9, 4) DEFAULT '0' NOT NULL,
	"pf_employer" numeric(9, 4) DEFAULT '0' NOT NULL,
	"gratuity" boolean DEFAULT false NOT NULL,
	"opening_year" integer,
	"opening_taxable" numeric(18, 2) DEFAULT '0' NOT NULL,
	"opening_tax" numeric(18, 2) DEFAULT '0' NOT NULL,
	"opening_gratuity" numeric(18, 2) DEFAULT '0' NOT NULL,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pay_components" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"name" text NOT NULL,
	"kind" varchar(10) NOT NULL,
	"tax" varchar(10) DEFAULT 'taxable' NOT NULL,
	"account_id" integer NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payroll_payments" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"run_id" integer NOT NULL,
	"kind" varchar(10) NOT NULL,
	"pay_date" date NOT NULL,
	"bank_account_id" integer NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"reference" varchar(60),
	"journal_id" integer,
	"cancelled_on" date,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payroll_rates" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"effective_from" date NOT NULL,
	"slabs" jsonb NOT NULL,
	"eobi_wage" numeric(18, 2),
	"eobi_employer" numeric(9, 4) DEFAULT '5' NOT NULL,
	"eobi_employee" numeric(9, 4) DEFAULT '1' NOT NULL,
	"sessi_rate" numeric(9, 4) DEFAULT '6' NOT NULL,
	"sessi_limit" numeric(18, 2),
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payroll_runs" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"number" varchar(30) NOT NULL,
	"month" varchar(7) NOT NULL,
	"journal_date" date NOT NULL,
	"status" varchar(20) DEFAULT 'draft' NOT NULL,
	"note" text,
	"journal_id" integer,
	"reversed_on" date,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"submitted_by" integer,
	"approved_by" integer,
	"approved_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "payslip_lines" (
	"id" serial PRIMARY KEY NOT NULL,
	"slip_id" integer NOT NULL,
	"line_no" integer NOT NULL,
	"kind" varchar(10) NOT NULL,
	"code" varchar(12) NOT NULL,
	"label" text NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"account_id" integer NOT NULL,
	"liability_id" integer,
	"component_id" integer,
	"advance_id" integer
);
--> statement-breakpoint
CREATE TABLE "payslips" (
	"id" serial PRIMARY KEY NOT NULL,
	"run_id" integer NOT NULL,
	"employee_id" integer NOT NULL,
	"department_id" integer,
	"location_id" integer,
	"month_days" integer NOT NULL,
	"employed_days" integer NOT NULL,
	"unpaid_days" numeric(5, 2) DEFAULT '0' NOT NULL,
	"inputs" jsonb NOT NULL,
	"tax_manual" numeric(18, 2),
	"tax_reason" text,
	"gross" numeric(18, 2) NOT NULL,
	"taxable" numeric(18, 2) NOT NULL,
	"income_tax" numeric(18, 2) NOT NULL,
	"deductions" numeric(18, 2) NOT NULL,
	"net" numeric(18, 2) NOT NULL,
	"employer_cost" numeric(18, 2) NOT NULL,
	"calc" jsonb NOT NULL,
	"payment_id" integer
);
--> statement-breakpoint
ALTER TABLE "employee_salaries" ADD CONSTRAINT "employee_salaries_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_salaries" ADD CONSTRAINT "employee_salaries_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_components" ADD CONSTRAINT "pay_components_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_components" ADD CONSTRAINT "pay_components_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_payments" ADD CONSTRAINT "payroll_payments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_payments" ADD CONSTRAINT "payroll_payments_run_id_payroll_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."payroll_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_payments" ADD CONSTRAINT "payroll_payments_bank_account_id_bank_accounts_id_fk" FOREIGN KEY ("bank_account_id") REFERENCES "public"."bank_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_payments" ADD CONSTRAINT "payroll_payments_journal_id_journals_id_fk" FOREIGN KEY ("journal_id") REFERENCES "public"."journals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_payments" ADD CONSTRAINT "payroll_payments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_rates" ADD CONSTRAINT "payroll_rates_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_journal_id_journals_id_fk" FOREIGN KEY ("journal_id") REFERENCES "public"."journals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_submitted_by_users_id_fk" FOREIGN KEY ("submitted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payslip_lines" ADD CONSTRAINT "payslip_lines_slip_id_payslips_id_fk" FOREIGN KEY ("slip_id") REFERENCES "public"."payslips"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payslip_lines" ADD CONSTRAINT "payslip_lines_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payslip_lines" ADD CONSTRAINT "payslip_lines_liability_id_accounts_id_fk" FOREIGN KEY ("liability_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payslip_lines" ADD CONSTRAINT "payslip_lines_component_id_pay_components_id_fk" FOREIGN KEY ("component_id") REFERENCES "public"."pay_components"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payslip_lines" ADD CONSTRAINT "payslip_lines_advance_id_employee_advances_id_fk" FOREIGN KEY ("advance_id") REFERENCES "public"."employee_advances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_run_id_payroll_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."payroll_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_payment_id_payroll_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payroll_payments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "employee_salaries_from" ON "employee_salaries" USING btree ("employee_id","effective_from");--> statement-breakpoint
CREATE UNIQUE INDEX "employees_code" ON "employees" USING btree ("company_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "pay_components_name" ON "pay_components" USING btree ("company_id","name");--> statement-breakpoint
CREATE INDEX "payroll_payments_run" ON "payroll_payments" USING btree ("run_id","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "payroll_rates_from" ON "payroll_rates" USING btree ("company_id","effective_from");--> statement-breakpoint
CREATE UNIQUE INDEX "payroll_runs_number" ON "payroll_runs" USING btree ("company_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "payroll_runs_month" ON "payroll_runs" USING btree ("company_id","month") WHERE status not in ('cancelled', 'reversed');--> statement-breakpoint
CREATE INDEX "payslip_lines_slip" ON "payslip_lines" USING btree ("slip_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payslips_run_employee" ON "payslips" USING btree ("run_id","employee_id");--> statement-breakpoint
CREATE INDEX "payslips_employee" ON "payslips" USING btree ("employee_id");--> statement-breakpoint
-- Starting set-up: salary tax slabs for July 2026 to June 2027 (Finance Act 2026) and common pay items. EOBI and SESSI wages are left blank to be entered.
INSERT INTO "payroll_rates" ("company_id", "effective_from", "slabs", "note") SELECT "id", '2026-07-01', '[{"over":"0","fixed":"0","rate":"0"},{"over":"600000","fixed":"0","rate":"1"},{"over":"1200000","fixed":"6000","rate":"11"},{"over":"2200000","fixed":"116000","rate":"20"},{"over":"3200000","fixed":"316000","rate":"25"},{"over":"4100000","fixed":"541000","rate":"29"},{"over":"5600000","fixed":"976000","rate":"32"},{"over":"7000000","fixed":"1424000","rate":"35"}]'::jsonb, 'Salary tax for July 2026 to June 2027' FROM "companies";--> statement-breakpoint
INSERT INTO "pay_components" ("company_id", "name", "kind", "tax", "account_id") SELECT a."company_id", v.name, v.kind, v.tax, a."id" FROM "accounts" a JOIN (VALUES ('House rent allowance', 'earning', 'taxable', '6000'), ('Utilities allowance', 'earning', 'taxable', '6000'), ('Medical allowance', 'earning', 'medical', '6000'), ('Overtime', 'earning', 'taxable', '6000'), ('Bonus', 'earning', 'taxable', '6040'), ('Gratuity paid', 'earning', 'taxable', '2370'), ('Other deduction', 'deduction', 'taxable', '2050')) AS v(name, kind, tax, code) ON a."code" = v.code;--> statement-breakpoint
-- Pay is confidential: only administrators get the new menu. They choose who else does, in User access.
INSERT INTO "user_responsibilities" ("user_id", "code") SELECT "id", 'PAY_MGR' FROM "users" WHERE "role" = 'admin' ON CONFLICT DO NOTHING;
