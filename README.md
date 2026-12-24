# asani.io ERP: Financials

An Oracle E-Business Suite-style financials suite built from the *asani.io ERP: Pakistan Tax
Compliance and Module Roadmap*: General Ledger on the 156-account chart, Receivables, Payables,
Fixed Assets and Cash Management, a rule-driven Pakistani tax engine (FBR sales tax, provincial
services tax, income-tax and sales-tax withholding), statutory registers, and financial dashboards,
all computed from posted entries.

## Run it

Requires Node 22+.

```bash
npm install
npm run db:migrate && npm run db:seed   # creates ./.data/pglite with the demo company
npm run db:demo                         # optional: posts Jul–Dec 2026 demo activity for the dashboards
npm run dev                             # http://localhost:3000
```

With no `DATABASE_URL` the app uses an embedded PostgreSQL (PGlite) in `./.data/pglite`, so nothing
else needs installing. For staging or production, set `DATABASE_URL` to a PostgreSQL 15+ server (see
`.env.example`) and run the same migrate and seed commands.

| Command | What it does |
|---|---|
| `npm test` | Runs the worked examples (§16) and control tests against an in-memory database |
| `npm run typecheck` | TypeScript check |
| `npm run db:reset` | Deletes the local database and re-seeds the demo company |
| `npm run db:demo` | Posts six months of demo invoices, bills, payments, payroll, depreciation, tax settlements and bank statements through the real services |
| `npm run db:generate` | Generates a migration after editing `src/db/schema.ts` |

### Signing in and security

Users sign in with work email and password at `/login`. The seeded users (`admin@`, `accountant@`,
`approver@`, `tax@example.com`) share a development password: `DEV_DEMO_PASSWORD` in
`src/db/seed.ts`, or `SEED_DEMO_PASSWORD` if you set it (required for any shared or production
database).

- **Passwords:** scrypt hashes. Five failed attempts (password or code) lock an account for 15
  minutes; an administrator can unlock it.
- **Sessions:** server-side, 8 hours. Only a SHA-256 of the cookie token is stored.
- **Two-factor sign-in (2FA):** each user can turn on an authenticator app (Google or Microsoft
  Authenticator, 1Password, Authy) in **Security & 2FA**: scan the QR code, confirm a code, save ten
  one-time recovery codes. Codes are standard TOTP (RFC 6238, 30 seconds, one step of clock drift,
  no reuse). Secrets are encrypted with AES-256-GCM using `APP_SECRET`, which a shared or production
  database must set. Administrators can require 2FA per user and reset it when a phone is lost.
- **New users:** administrators use **Setup → Create user**: identity, role, responsibilities, a
  generated temporary password and the 2FA requirement. At first sign-in the user must choose their
  own password and then (if required) set up 2FA; until then every page shows only those steps.
- **Audit:** sign-ins (and the method used), failures, lockouts, password changes and every 2FA
  change are in the audit log.

### Navigation (Oracle EBS style)

- **Home** is task-first: tabs for your responsibilities, **Start a task** (the four things that
  responsibility does most), **Needs attention** (approvals, drafts to post, unreconciled banks…),
  the month-end close checklist with progress, and then every function of the responsibility, with
  **Setup** folded at the bottom.
- Every screen shows a breadcrumb (responsibility / menu group / function). Invoices and bills show
  their progress (draft → posted → accepted by FBR → paid) and a **History** of every change.
- Responsibilities: *General Ledger Super User* (every function, including the subledgers),
  *Receivables Manager*, *Payables Manager*, *Inventory Manager*, *Payroll Manager*, *Fixed Assets Manager*,
  *Cash Management Super User*, *Pakistan Tax Manager*, *Projects and Joint Ventures Manager*, *Cost Accounting
  Manager*, *Group Finance Manager* and *Audit and Controls Manager*. Inside a module, the left menu shows the current responsibility with Setup
  pinned at the bottom.
- **Dashboards** (header): executive summary, profit and departments, receivables and payables,
  cash and treasury, tax and compliance, fixed assets.
- **Responsibilities are the access list.** A page opens only if one of the user's responsibilities
  includes it, even by direct link; otherwise it shows "not in your responsibilities" (HTTP 403,
  via Next's `forbidden()`, enabled with `experimental.authInterrupts`). Checked on the server for
  every page and action, see
  `canOpen` in `src/lib/responsibilities.ts`). Dashboards follow the modules they summarise, and
  user administration is for administrators only. What a user may *do* on a page is still decided by
  their role (maker-checker).
- The header has a function search (⌘K) over the user's own menus.

## What is in scope

| Area | Included |
|---|---|
| General ledger | 156-account chart (from `data/chart-of-accounts.csv`), location and department segments, fiscal year Jul–Jun with monthly periods, manual journals with maker-checker, reversal and auto-reversal, period close and admin reopen with reason, account ledger drill-down |
| Party master | NTN, STRN, CNIC, provincial registration, province, ATL status and check date, non-resident flag, simulated-invoice register flag, default withholding category, credit limit and terms |
| Tax engine | Versioned tax codes with effective dates; FBR goods vs provincial services by place of supply; standard, reduced, zero-rated, exempt, Third Schedule (retail price) and further tax on unregistered buyers; input-credit blocking (supplier not on ATL, simulated-invoice register, non-creditable codes); reverse charge on imported services; income-tax withholding by section, payee type and ATL; Eleventh Schedule sales-tax withholding |
| Receivables | Invoices, credit and debit notes (rated at the original invoice's date), exports, exempt supplies, advance invoices, receipts with customer-deducted income tax and sales tax, credit-limit check, aging, FBR e-invoice submission (simulated) |
| Payables | Bills and debit notes, duplicate supplier-invoice check, non-creditable tax capitalised to assets or expensed to 5070, payments with withholding computed at payment, maker-checker on payment approval |
| Tax and compliance | Monthly sales-tax settlement per authority, payment with CPR, tax-period workflow (open → in preparation → filed → locked), withholding register with challan deposit, sales and purchase registers, tax-account reconciliation, CSV exports |
| Reports | Trial balance, income statement, balance sheet, aging; all from posted journals only |
| Fixed Assets | Asset categories with book and tax (Third Schedule) rates; manual additions; additions from posted Payables lines at cost including capitalised tax; monthly depreciation (straight line or reducing balance, catch-up from the in-service month, one journal by department); retirement with gain or loss; book and tax register |
| Cash Management | Bank accounts with IBAN; bank statements entered or pasted as CSV; auto and manual reconciliation to ledger lines; journals for statement-only items (bank charges, profit); bank transfers; cash position and bank reconciliation statement |
| Organization | Departments HR, OPS, FIN, PROC, IT and locations, editable in Setup; every journal line carries the segments |
| Dashboards | KPIs (revenue, profit, margins, cash, AR/AP, DSO/DPO, current ratio), monthly revenue vs expenses, cumulative profit, cash in/out, spending by department, aging, e-invoice status, output vs input tax, withholding outstanding, depreciation and NBV by category; each chart has a hover tooltip and a table view |
| Projects and joint ventures | Project budgets, milestones, time, percent complete, forecast; partner shares, billing and settlement |
| Cost accounting and production | Cost and profit centres, allocations, break-even, profit by customer and project; bills of materials, work orders, standard cost and variances |
| Group accounts and planning | Consolidation with translation, goodwill, minority interest and equity method; best, expected and worst case forecasts |
| Revenue contracts | Price allocation, revenue over time, by milestone, usage or cost; recurring invoices; customer advances |
| Audit and registers | Audits with findings and follow-up, checks for unusual journals, 23 registers with owners and reminders |
| Approvals | Extra signatures by amount, personal limits, delegation, list of everything waiting |
| Integration | Accounting hub and a REST API (see below) |
| Controls | Audit log on every change; sign-in with lockout; live month-end checklist (§18) including bank reconciliation and depreciation |

## How it is built

```
src/
  db/            Drizzle schema, client (Postgres or PGlite), seed
  domain/        All business rules; no UI code
    core/        context, permissions, audit, numbering, errors
    gl/          periods, journals
    tax/         engine (pure functions), rate repository, settlement
    ar/ ap/      documents, receipts, payments, e-invoice provider
    fa/          asset register, depreciation, retirements, tax WDV
    cm/          bank statements, reconciliation, transfers, cash position
    analytics.ts dashboard figures (all from posted journals)
    setup.ts     departments, locations, users, passwords
    reports.ts   trial balance, statements, registers, reconciliation
  app/           Next.js pages: (app)/ is the signed-in area, login/ is public;
                 app/actions.ts is the only door from the UI into domain/
  lib/           session (sign-in), responsibilities (EBS menus), lookups
  proxy.ts       sends visitors without a session to /login (the real check is in getCtx)
  components/    shared UI
drizzle/         migrations; 0001_integrity.sql holds the database-level controls
tests/           worked examples and control tests
```

### Controls enforced by the database, not only the app

`drizzle/0001_integrity.sql` adds triggers so that even a direct SQL session cannot:

- change or delete a posted journal (the only allowed change is marking it reversed);
- post a journal whose debits and credits differ;
- post into a closed period;
- edit or delete audit-log rows or stored document tax lines;
- change the totals, number or journal link of a posted invoice or bill.

### Decisions worth knowing

- **Tax is never typed in.** Every document line goes through `domain/tax/engine.ts`, and the code,
  rule version and the reasons behind each tax line are stored with the document. Changing a rate
  creates a new version from its effective date; posted documents keep the version they used.
- **Invoices post to the ledger immediately** and show an e-invoice status of *pending* until FBR
  accepts them (PDF §32, item 5). The month-end checklist stays open while any are pending.
  `SimulatedProvider` in `domain/ar/einvoice.ts` stands in for the PRAL/FBR API; submissions are
  idempotent per invoice.
- **Withholding is worked out at payment, not on the bill**, because the vendor's ATL status on the
  payment date decides the rate. The approver approves a fixed amount;
  if the recalculation at posting differs, posting is refused.
- **Control accounts** (1100 receivables, 2010 payables, 2040 GRNI) accept postings only from their
  subledger; manual journals to them are rejected.
- **Money** is `NUMERIC(18,2)` in the database and `decimal.js` in code; rates are percentages in
  `NUMERIC(9,4)`.

### Documents, tax and safety nets

- **Edit before posting.** Draft sales invoices and supplier bills have an **Edit** button (on the
  document and in the lists). Posted documents are corrected with credit or debit notes, as before.
- **Tax is automatic; manual is an option.** The tax engine calculates every line. Switch the Tax
  panel to *Enter manually* to type a different amount: a reason is required, the calculated figure
  stays visible, the document is flagged "manual", and the change is in the tax line's reasons and
  the audit trail (`src/domain/tax/overrides.ts`).
- **Fixed assets from a supplier invoice.** *Add asset → Bought on a supplier invoice* takes the
  supplier, invoice number, date, amount and (automatic or manual) tax, books and posts the bill in
  Payables and adds the asset from it in one step, so the supplier can be paid and creditable input
  tax is claimed. *No invoice* keeps the offset-account route for opening balances and transfers.
- **Approvals.** Closing or reopening a period, and unlocking a filed or locked tax return for
  amendment, are requests that an administrator approves in **Approvals** (`/approvals`). The approver
  must be someone else, unless the company has only one active administrator (then it is logged as
  self-approved). Tax returns are no longer locked for good.
- **Backups** (Setup → Backups and history, administrators): *Back up now*, an automatic daily backup
  at the first sign-in of the day (14 kept), download, and restore. A restore first takes a
  "Before restore" backup, replaces all data in one transaction and signs everyone out. Files are in
  `BACKUP_DIR` (default `./.data/backups`); on hosting with a temporary disk, point it at durable
  storage.
- **Recurring journals** (General Ledger → Journals): enter a journal once with how often it repeats
  (monthly, quarterly, yearly) and its first and last dates. Each due copy is created when someone who
  can enter journals signs in (or with *Create due now*) and goes for approval like any manual journal.
- **Automatic bank reconciliation:** saving a statement matches its lines to the ledger by amount
  within 10 days, preferring the line whose document number appears in the reference, then the same
  date; ambiguous lines are left for a person. Lines worded as bank charges or profit on deposit are
  booked to the account of that name and reconciled. *Auto-reconcile all* reruns it on every open statement.
- **Sign-in history** (Setup → Security, administrators): every sign-in, sign-out and failed attempt
  with date, time, method, IP address and browser.
- **Departments** are on supplier bills, journals and assets (cost centres for the expense-by-
  department dashboard). They were removed from the sales invoice form: HR, OPS, FIN, PROC and IT
  do not earn revenue and nothing reports revenue by department.

## Before going live

1. **Check every seeded rate** (`src/db/seed.ts`) against the current Finance Act, provincial acts and
   FBR circulars with your tax adviser. They follow the PDF's figures, which the PDF itself marks
   as needing verification. Change them through *Tax codes & rates → New version*, not by editing
   rows.
2. Set `SEED_DEMO_PASSWORD` (or create users in Setup) before seeding any shared database, serve
   over HTTPS (session cookies are `Secure` in production), and consider SSO and two-factor sign-in.
3. Build the PRAL/FBR e-invoice connector behind the `EInvoiceProvider` interface and test it in the
   FBR sandbox.
4. Run against managed PostgreSQL with backups and point-in-time recovery.

## Roadmap (from the PDF)

| Phase | Next |
|---|---|
| 3 | Live FBR/PRAL e-invoicing, Annex-C/Annex-A return files, IRIS withholding statements, ATL list import |
| 4 | ✅ Cash and bank reconciliation, fixed assets with tax and accounting depreciation (built). Revaluation, impairment and transfers (built). Next: bank statement file formats per bank |
| 5 | ✅ Purchase orders, goods received and three-way match, stock quantities and valuation, manufacturing (built). Next: batches and serial numbers |
| 6 | ✅ Payroll with salary tax u/s 149, EOBI, SESSI, provident fund, gratuity and payslips (built). Next: leave, salary tax certificates, FBR return files |
| 7 | ✅ Budgets, bank revaluation, leases, loans, expenses, credit control, close, year-end, projects and consolidation (built). Next: foreign-currency documents |

The full list, module by module: [docs/feature-coverage.md](docs/feature-coverage.md).

## API

An administrator makes a key in **Setup → Access for other systems**. It is shown once and only its hash is stored.
A key can never see or do more than the administrator who made it. At most 120 calls a minute; every call is logged.

```bash
curl -H "Authorization: Bearer $KEY" "http://localhost:3000/api/v1/trial-balance?from=2026-07-01&to=2026-12-31"
curl -X POST -H "Authorization: Bearer $KEY" -d '{"events":[{"type":"shop_sale","reference":"S-1","date":"2026-12-01","data":{"total":"1000"}}]}' http://localhost:3000/api/v1/events
```

`accounts`, `parties`, `invoices` and `bills` give 200 rows at a time; pass `?after=<next>` for more. `events` needs a
key that can write and a rule in **Accounting hub**. An event with the same type and reference is posted once only.

## Note on `AGENTS.md`

`next dev` writes `AGENTS.md` (guidance for AI coding agents about this Next.js version) and
re-adds it if deleted. It is harmless; commit it or add it to `.gitignore`.

## Documents (invoices, vouchers, certificates)

`/documents` lists every financial document, prepared automatically from posted records: sales tax invoices (with FBR number and QR), credit and debit notes, receipt vouchers, customer statements, purchase invoice vouchers, supplier notes, payment vouchers, withholding tax certificates and journal vouchers. Filter by type, party and dates; open one to print or save as PDF (`/print/<kind>/<id>`), print a batch (`/print/batch`, up to 100 at a time), or download the register as CSV. Who can print what follows the module that owns the document (`PRINT_OWNER` in `src/lib/responsibilities.ts`). Detail pages have a Print / PDF button, and posted payments with tax withheld also have Tax certificate.
