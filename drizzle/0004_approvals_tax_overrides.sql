CREATE TYPE "public"."approval_kind" AS ENUM('period_close', 'period_reopen', 'tax_unlock');--> statement-breakpoint
CREATE TYPE "public"."approval_status" AS ENUM('pending', 'approved', 'rejected', 'withdrawn');--> statement-breakpoint
CREATE TABLE "approval_requests" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"kind" "approval_kind" NOT NULL,
	"period_id" integer NOT NULL,
	"jurisdiction" "jurisdiction",
	"reason" text NOT NULL,
	"status" "approval_status" DEFAULT 'pending' NOT NULL,
	"requested_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_by" integer,
	"decided_at" timestamp with time zone,
	"decision_note" text
);
--> statement-breakpoint
ALTER TABLE "ap_bills" ADD COLUMN "tax_overrides" jsonb;--> statement-breakpoint
ALTER TABLE "ap_bills" ADD COLUMN "tax_override_reason" text;--> statement-breakpoint
ALTER TABLE "ar_invoices" ADD COLUMN "tax_overrides" jsonb;--> statement-breakpoint
ALTER TABLE "ar_invoices" ADD COLUMN "tax_override_reason" text;--> statement-breakpoint
ALTER TABLE "fixed_assets" ADD COLUMN "invoice_no" varchar(60);--> statement-breakpoint
ALTER TABLE "fixed_assets" ADD COLUMN "invoice_date" date;--> statement-breakpoint
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_period_id_periods_id_fk" FOREIGN KEY ("period_id") REFERENCES "public"."periods"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "approval_requests_status" ON "approval_requests" USING btree ("company_id","status");