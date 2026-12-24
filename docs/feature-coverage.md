# What is built from the feature list

Checked against *ERP Financial Management: Features Only* (40 modules) on 23 December 2026.

- **Mostly**: the everyday work of the module is there; the gaps are listed.
- **Partly**: a useful part works; larger pieces are missing.
- **Register**: a list with owners, dates and reminders. It does not post to the ledger.
- **Not yet**: nothing usable.

No module has every line of the list. Intercompany was left out on request: the segment, intercompany journals, module 8, and the intercompany lines in modules 9, 16, 17, 36 and 39.

| # | Module | State | Works now | Still missing |
|---|---|---|---|---|
| 1 | General ledger | Mostly | Chart, department, location and project segments, manual, recurring, reversing, imported and copied journals, cost allocations, files, approval, periods, year-end, all four statements, registers, drill-down, checks for unusual journals | Several ledgers or companies, product segment, cross-validation rules, statistical journals, journal batches |
| 2 | Accounts payable | Mostly | Suppliers, bank details approved by a second person, bills, debit notes, purchase orders, three-way match with price tolerance, payment runs, partial payments, approval, reversal, bank payment file (CSV), withholding, aging, supplier reviews | OCR, recurring and foreign-currency bills, early-payment discounts, cheque printing, each bank's own file layout |
| 3 | Accounts receivable | Mostly | Invoices, recurring and milestone invoices, notes, receipts, advances applied or refunded, receipt reversal, statements, reminder letters to print, credit limits and holds, expected losses, write-offs, promises and disputes | Foreign-currency invoices, reminders by email or message, payment gateway |
| 4 | Fixed assets | Mostly | Register, additions from bills and projects, five depreciation methods, book and tax, revaluation, impairment and its reversal, transfer, reclassification, split, disposal, movement schedule, QR tags, registers for insurance, warranty, maintenance and physical checks | Components with their own lives, scanning tags from a phone app |
| 5 | Cash management | Mostly | Banks with IBAN check, statements, automatic and manual matching, transfers, charges, position, cash counts with the difference posted, cheque register, registers for signatories and cheque books | Bank branches, live bank feeds, SWIFT |
| 6 | Tax | Mostly | Sales tax (federal, provincial), withholding, reverse charge, returns workflow, challans, certificates, reconciliation, deferred tax on fixed assets and provisions, compliance calendar | Excise duty, deferred tax on tax losses, live FBR and provincial connections (e-invoicing is simulated) |
| 7 | Expenses | Mostly | Claims, categories, limits, receipt rules, advances, approval, reimbursement, project on a claim, files, register of company cards | Card statement import, receipt OCR, travel requests |
| 8 | Intercompany | Left out | | |
| 9 | Consolidation | Mostly | Group companies, trial balances brought in and mapped, translation, goodwill, minority interest, equity method, elimination entries, group statements and cash flow, approval that fixes the figures | Automatic matching of balances between companies, step acquisitions and disposals, goodwill impairment test |
| 10 | Revenue management | Mostly | Contracts, promises, price allocation, revenue over time, by milestone, usage or cost, price changes and renewals, contract assets and liabilities, revenue billed ahead | Variable consideration, contract costs, a new promise added to a running contract |
| 11 | Leases | Mostly | Right-of-use asset, liability, interest, depreciation, yearly increases, early end, maturity table | Modification, renewal, reassessment, impairment |
| 12 | Budgeting | Mostly | By account, department, project and month, versions, scenarios, approval, transfer, freeze, open-order commitments, blocking, comparison with actual | Carry-forward to the next year |
| 13 | Cost accounting | Mostly | Cost and profit centres in a hierarchy, allocations by percent, driver or sales, contribution and break-even, profit by customer and project, gross profit by item | Activity-based costing, allocations in steps |
| 14 | Treasury | Mostly | Loans, term deposits, 13-week forecast, bank revaluation, maturities; registers for facilities, covenants (tested against actual ratios), investments, and forward contracts (valued at your latest rate) | Hedge accounting entries, risk limits, dealing |
| 15 | Collections and credit | Mostly | Grading, contact notes, promises, disputes, holds, write-offs, expected losses, collectors with approach and next action, reminder letters | Email, SMS and WhatsApp reminders |
| 16 | Financial closing | Mostly | Tasks with owners, dates, order and system checks, closing blocked until finished, year-end and undo | Closing certificates, close-time measures, several companies |
| 17 | Reconciliation | Mostly | Receivables, payables, assets, banks, tax, goods received, leases, loans, prepaids, advances, stock, payroll; preparer and reviewer | Fuzzy matching, templates, reconciliation aging |
| 18 | Accounting hub | Mostly | A rule for each kind of event, events by CSV or API, posted once however often they are sent, problems kept and retried | Several accounting methods side by side |
| 19 | Joint ventures | Mostly | Partners and shares, costs and income from the ledger, partner billing, late costs, settlement, statements, end of a venture | Shares that change part way, non-operated ventures |
| 20 | Projects | Mostly | Budget, tasks and milestones, milestone billing, time with approval, percent complete, work done against billed, forecast, project profit and cash, capital work turned into an asset | Billing for time automatically, resource planning, Gantt chart |
| 21 | Multi-currency | Partly | Rates and history, month-end revaluation of foreign bank accounts, translation in group accounts | Foreign-currency invoices, bills and payments, realized gains, automatic rates |
| 22 | Planning and analysis | Mostly | Best, expected and worst case from the last twelve months and seven drivers, with monthly profit, cash and closing balance sheet, compared side by side; budget scenarios, cash forecast | Plans by department, workforce planning, plans longer than three years |
| 23 | Statutory reporting | Mostly | Financial statements, comparative profit or loss, segments, tax reports; registers for notes (prepared and approved) and related parties; filing calendar | SECP formats, XBRL, notes filled from the ledger |
| 24 | Audit management | Mostly | Internal and external audits, plan steps, information requests, working papers, findings with response and follow-up | Sampling, risk-based yearly plan |
| 25 | Internal controls | Mostly | Preparer and approver kept apart, amount limits per person, several signatures, delegation, checks for duplicates, Sundays, round amounts and amounts just under a limit; registers for controls, tests and exceptions; audit log that cannot be changed | Report of clashing rights, rules you write yourself |
| 26 | Advanced payments | Mostly | Payment runs, approval, status, bank file for approved supplier accounts only, failed payments reversed, cheque register, salary payments | Sending to the bank directly, wires, positive pay |
| 27 | Prepaids and accruals | Mostly | Schedules, monthly entries, accruals that reverse, early end | Dedicated screens per accrual type |
| 28 | Payroll accounting | Mostly | Employees and salary history, monthly payroll with approval, allowances, overtime, bonuses, unpaid days, part months, salary tax by slab, EOBI, SESSI, provident fund, gratuity, advances recovered from pay, salary payments and deposits, reversal, payslips, bank transfer list, cost by department, yearly report, pay kept confidential | Leave and attendance, second payroll in a month, loans with instalments, leave encashment and bonus accruals, WPPF and WWF, actuarial gratuity (IAS 19), salary tax certificates and FBR return files, employee self-service |
| 29 | Inventory and manufacturing | Mostly | Quantity and value by location, average cost and first in first out, returns, landed cost, transfers, counts, adjustments, own use, write-downs, reorder alerts, stock age, profit by item; bills of materials with versions, work orders, work in process, labour and overhead, scrap, standard cost and variances | Batches and serial numbers, expiry dates, units conversion, consignment, operations and routing |
| 30 | Documents | Partly | Files on records, access by responsibility, printed documents, register of controlled documents with version, confidentiality, expiry and owner | Search inside files, electronic signatures, OCR |
| 31 | AI | Not yet | | All of it. Needs an AI service and its key |
| 32 | Dashboards | Mostly | Executive, profit, receivables and payables, cash, tax, assets, ratios | Dashboards you arrange yourself |
| 33 | Alerts | Partly | In the app: overdue, credit, budget, cash, duplicates, approvals, tax, maturities, close, stock, unpaid salaries, and every register's due dates | Email, SMS, WhatsApp, push |
| 34 | Workflows | Mostly | Extra signatures by amount, department and person, personal limits, delegation, target days, list of everything waiting (journals, payments, orders, claims, stock entries) | Drawing your own steps, automatic escalation by message; budgets, payroll and periods still take one approval |
| 35 | Integrations | Partly | CSV in and out, REST API with keys (read accounts, parties, invoices, bills and trial balance; send events) with limits and a call log | SOAP, webhooks, bank and gateway links |
| 36 | Organisation | Partly | One company, departments in a hierarchy, locations, projects; register of units and branches | Several companies in one system |
| 37 | Master data | Mostly | Accounts, parties, tax, banks, items, periods, rates, numbering, projects, approval rules | Payment methods, approval of changes to customers and suppliers |
| 38 | Security | Mostly | Users, roles, responsibilities, two-factor, lockout, login history, API keys stored only as a hash | Limits by field, department and branch, masking |
| 39 | Reporting | Mostly | Standard reports, registers, filters, CSV, printing, drill-down, report builder with rows, columns and filters, saved reports | Reports sent on a schedule |
| 40 | Localisation | Partly | Pakistan: rupee, NTN, STRN, provincial tax, withholding, IBAN | Languages, time zones, other countries, SECP formats |

## Needs accounts with outside services

Live FBR and provincial e-invoicing, bank feeds, payment gateways, automatic exchange rates, email, SMS, WhatsApp, OCR and AI. Each needs your own sign-up and keys.

## Check before relying on it

- New screens open for administrators straight away. For everyone else, add the responsibility in *Setup, Users*: Projects and Joint Ventures, Cost Accounting, Group Accounts, or Audit and Controls. Screens added to an existing responsibility open for the people who have it.
- Group accounts: the historical rate applies to all of a foreign company's equity. Have your auditor review the first set. The change in translation is shown within financing activities in the group cash flow.
- Revenue contracts, deferred tax, joint ventures, revaluation and impairment follow IFRS in simple cases. Have your accountant review the first entries of each kind.
- Revaluation surplus: when the asset is sold, move what is left of its surplus to retained earnings by journal.
- Bank payment file: a plain list with supplier, bank, IBAN and amount. Your bank may want its own column order.
- An API key can do what its administrator can. Give each system its own key, read-only unless it sends events.
- Stock: when you turn it on for an item, enter its opening quantity and cost. *Reconciliations* shows a difference until the ledger and the stock records agree.
- Payroll: check the salary tax slabs for July 2026 to June 2027 with FBR, and enter the notified wage for EOBI and the SESSI wage limit yourself; published guides disagree on both. EOBI for part months is by days employed. If the company's provident fund share is above the tax-free limit, enter that person's income tax by hand.
- Loss rates on *Expected credit losses* are examples; use your own history.
- Lease and loan rates, tax rates and policies need review by your accountant or auditor.