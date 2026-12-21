# asani.io ERP: Financials

Phase 1–2 of the *asani.io ERP: Pakistan Tax Compliance and Module Roadmap*: a general ledger on the
156-account chart, receivables and payables with a rule-driven Pakistani tax engine (FBR sales tax,
provincial services tax, income-tax and sales-tax withholding), and the statutory registers and
reconciliations built from posted data.

## Run it

Requires Node 22+.

```bash
npm install
npm run db:migrate && npm run db:seed   # creates ./.data/pglite with the demo company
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
| `npm run db:generate` | Generates a migration after editing `src/db/schema.ts` |

**Sign-in is not built yet.** The "Acting as" menu in the header switches between the four seeded users
(admin, accountant, approver, tax filer) through a cookie, so you can try maker-checker and role
permissions. Real authentication must replace `src/lib/session.ts` before this runs anywhere other
than a developer's machine.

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
| Controls | Audit log on every change; dashboard with the live month-end checklist (§18) |

## How it is built

```
src/
  db/            Drizzle schema, client (Postgres or PGlite), seed
  domain/        All business rules; no UI code
    core/        context, permissions, audit, numbering, errors
    gl/          periods, journals
    tax/         engine (pure functions), rate repository, settlement
    ar/ ap/      documents, receipts, payments, e-invoice provider
    reports.ts   trial balance, statements, registers, reconciliation
  app/           Next.js pages; app/actions.ts is the only door from the UI into domain/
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

## Before going live

1. **Check every seeded rate** (`src/db/seed.ts`) against the current Finance Act, provincial acts and
   FBR circulars with your tax adviser. They follow the PDF's figures, which the PDF itself marks
   as needing verification. Change them through *Tax codes & rates → New version*, not by editing
   rows.
2. Replace the dev-only user switcher with real authentication and keep the role map in
   `domain/core/permissions.ts`.
3. Build the PRAL/FBR e-invoice connector behind the `EInvoiceProvider` interface and test it in the
   FBR sandbox.
4. Run against managed PostgreSQL with backups and point-in-time recovery.

## Roadmap (from the PDF)

| Phase | Next |
|---|---|
| 3 | Live FBR/PRAL e-invoicing, Annex-C/Annex-A return files, IRIS withholding statements, ATL list import |
| 4 | Cash and bank reconciliation, fixed assets with tax and accounting depreciation |
| 5 | Inventory and purchasing (GRN, GRNI, three-way match) |
| 6 | Payroll (salary withholding u/s 149, EOBI, SESSI) |
| 7 | Consolidation, budgets, multi-currency revaluation |

## Note on `AGENTS.md`

`next dev` writes `AGENTS.md` (guidance for AI coding agents about this Next.js version) and
re-adds it if deleted. It is harmless; commit it or add it to `.gitignore`.
