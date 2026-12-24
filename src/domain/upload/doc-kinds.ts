/** The columns of everything that is uploaded through its own screen's service (services.ts). Plain data. */
import type { UploadColumn, UploadKind } from "./kinds";
import { GOODS_SERVICE, PROVINCE_LIST, TAX_LIST, YES_NO } from "./lists";

const c = (key: string, label: string, example = "", o: Partial<UploadColumn> = {}): UploadColumn => ({ key, label, example, ...o });
const need = { required: true }, line = { line: true }, day = { type: "date" as const };
const DATE = "Like 2026-12-31 or 31/12/2026";
const LOC = c("location", "Location", "", { hint: "Location code", also: ["branch", "site"] }), DEP = c("department", "Department", "", { hint: "Department code", also: ["dept", "cost centre", "cost center"] }), PRJ = c("project", "Project", "", { hint: "Project code", also: ["job"] });
const ITEM = c("item", "Item", "PUMP-01", { ...line, hint: "Item code. Leave blank for something not in Items", also: ["item code", "product", "product code", "sku"] }), TEXT = c("text", "Details", "Industrial water pump", { ...line, hint: "Needed when there is no item", also: ["description", "line description", "particulars", "narration"] });
const QTY = c("qty", "Quantity", "2", { ...line, ...need, also: ["qty", "units"] }), PRICE = c("price", "Unit price", "100000", { ...line, ...need, hint: "Before tax", also: ["price", "rate"] });
const KIND = c("kind", "Goods or service", "", { ...line, options: GOODS_SERVICE, hint: "Needed when there is no item", also: ["type"] }), ACC = c("account", "Account", "", { ...line, hint: "Account code. Blank uses the item's account", also: ["account code", "gl code"] });
const TAX = c("tax", "Sales tax", "", { ...line, options: TAX_LIST, hint: "Standard, Reduced, Zero rated, Exempt, Retail price or Special. Blank uses the item's", also: ["tax category", "tax type"] });
const CUSTOMER = c("customer", "Customer", "C001", { ...need, hint: "Customer code or exact name", also: ["customer code", "customer name", "party"] }), SUPPLIER = c("supplier", "Supplier", "V001", { ...need, hint: "Supplier code or exact name", also: ["supplier code", "supplier name", "vendor", "vendor code", "vendor name", "party"] });
const BANK = c("bank", "Bank account", "", { ...need, hint: "Its name here, IBAN or account code", also: ["bank", "account", "bank name", "paid from", "received in"] });

export const DOC_KINDS_UP = {
  journals: {
    area: "Ledger", label: "Journals", one: "journal", many: "journals", perm: "journal.create", list: "/gl/journals", group: "journal", direct: true, again: true, max: 2000,
    note: "One row for each line. Rows with the same Journal number make one journal, and its debits must equal its credits. They are posted to the ledger when you import them, with no approval step.",
    columns: [
      c("journal", "Journal", "EXAMPLE", { ...need, hint: "Any number. The same on every line of one journal", also: ["journal no", "journal number", "voucher", "voucher no", "voucher number", "jv no", "jv", "entry no", "document no"] }),
      c("date", "Date", "2026-12-31", { ...need, ...day, hint: DATE, also: ["journal date", "voucher date", "entry date", "posting date"] }),
      c("text", "Description", "December electricity", { ...need, hint: "What the journal is for", also: ["journal description", "narration", "particulars", "remarks"] }),
      c("account", "Account", "6110", { ...line, ...need, hint: "Account code", also: ["account code", "gl code", "account no", "code"] }),
      c("debit", "Debit", "50000", { ...line, also: ["dr", "debit amount"] }), c("credit", "Credit", "", { ...line, also: ["cr", "credit amount"] }),
      { ...DEP, ...line }, { ...LOC, ...line }, { ...PRJ, ...line }, c("note", "Line note", "", { ...line, also: ["line description", "line narration", "memo"] }),
      c("reverse", "Reverse on", "", { ...day, hint: "Optional date to reverse an accrual", also: ["auto reverse on", "reversal date"] }),
    ],
    more: [{ journal: "EXAMPLE", account: "2020", credit: "50000" }],
  },
  assets: {
    area: "Ledger", label: "Fixed assets", one: "asset", many: "assets", perm: "fa.manage", list: "/fa/assets", posts: true, again: true, max: 2000,
    note: "For assets bought in the years open here. Assets from your old system, with depreciation already charged, come later with the opening balances.",
    columns: [
      c("name", "Description", "EXAMPLE", { ...need, also: ["asset", "asset name", "asset description"] }), c("category", "Category", "", { ...need, hint: "Asset category code or name", also: ["asset category", "class"] }), c("date", "In service from", "2026-12-01", { ...need, ...day, hint: DATE, also: ["in service date", "purchase date", "date", "capitalisation date"] }),
      c("cost", "Cost", "250000", { ...need, also: ["amount", "purchase cost"] }), c("offset", "Paid from account", "1020", { ...need, hint: "Account code credited, such as a bank or work in progress", also: ["offset account", "credit account"] }),
      c("residual", "Residual value", "0", { also: ["salvage value", "scrap value"] }), c("life", "Life in months", "", { hint: "Blank uses the category's", also: ["useful life", "life months"] }), c("tag", "Tag no", "", { also: ["tag", "asset tag", "asset no", "asset code"] }), c("serial", "Serial no", "", { also: ["serial", "serial number"] }),
      LOC, DEP, c("custodian", "Kept by", "", { also: ["custodian", "employee"] }), { ...SUPPLIER, required: false, example: "" }, c("invoice", "Invoice no", "", { also: ["supplier invoice no", "invoice number"] }), c("invoiceDate", "Invoice date", "", { ...day }), PRJ,
    ],
  },
  assetCategories: {
    area: "Ledger", label: "Asset categories", one: "asset category", many: "asset categories", perm: "setup.manage", list: "/fa/categories", note: "How each group of assets is depreciated, and the accounts it uses.",
    columns: [c("code", "Code", "EXAMPLE", need), c("name", "Name", "Office equipment", need), c("asset", "Asset account", "1530", { ...need, hint: "Account code", also: ["account"] }), c("accum", "Accumulated depreciation account", "1630", { hint: "Account code" }), c("expense", "Depreciation expense account", "6300", { hint: "Account code", also: ["expense account"] }),
      c("method", "Method", "Straight line", { options: ["Straight line","Reducing balance","Double declining","Sum of years","Units","None"], hint: "Straight line, Reducing balance, Double declining, Sum of years, Units or None. Blank means Straight line", also: ["depreciation method"] }), c("life", "Life in months", "60", { also: ["useful life"] }), c("rate", "Yearly rate %", "", { hint: "For reducing balance", also: ["rate", "depreciation rate"] }), c("taxRate", "Tax rate %", "15", { hint: "Third Schedule rate", also: ["tax depreciation rate"] })],
  },
  invoices: {
    area: "Sales", label: "Customer invoices", one: "invoice", many: "invoices", perm: "ar.post", list: "/ar/invoices", group: "invoice", max: 2000,
    note: "One row for each line. Rows with the same Invoice number make one invoice. Tax is worked out as usual, and they are saved as drafts until posted. Your own number is kept as the reference.",
    columns: [c("invoice", "Invoice", "EXAMPLE", { ...need, hint: "Your number. The same on every line of one invoice", also: ["invoice no", "invoice number", "bill no", "document no", "reference"] }), CUSTOMER, c("date", "Date", "2026-12-31", { ...need, ...day, hint: DATE, also: ["invoice date"] }), c("due", "Due date", "", { ...day, hint: "Blank uses the customer's payment days" }),
      ITEM, TEXT, QTY, PRICE, KIND, TAX, ACC, c("place", "Place of supply", "", { options: PROVINCE_LIST, hint: "Province. Blank uses the customer's", also: ["province"] }), LOC, DEP, PRJ, c("notes", "Notes", "", { also: ["remarks"] })],
  },
  receipts: {
    area: "Sales", label: "Customer receipts", one: "receipt", many: "receipts", perm: "ar.post", list: "/ar/receipts", group: "receipt", posts: true, again: true, max: 2000,
    note: "One row for each invoice paid. Rows with the same Receipt number make one receipt. The invoices must already be posted.",
    columns: [c("receipt", "Receipt", "EXAMPLE", { ...need, hint: "Any number. The same on every row of one receipt", also: ["receipt no", "receipt number", "voucher no"] }), CUSTOMER, c("date", "Date", "2026-12-31", { ...need, ...day, hint: DATE, also: ["receipt date"] }), BANK, c("amount", "Amount received", "100000", { ...need, hint: "What reached the bank, in total", also: ["amount", "received"] }),
      c("wht", "Income tax withheld", "", { also: ["wht", "tax deducted", "withholding"] }), c("stw", "Sales tax withheld", ""), c("certificate", "Certificate no", ""), c("cheque", "Cheque or reference no", "", { also: ["cheque no", "instrument no", "reference", "reference no"] }),
      c("invoice", "Invoice", "", { ...line, hint: "Our invoice number or your reference. Blank keeps it as an advance", also: ["invoice no", "invoice number", "against invoice"] }), c("applied", "Amount for this invoice", "", { ...line, hint: "Needed when a receipt has more than one row", also: ["applied", "allocated"] })],
  },
  bills: {
    area: "Purchases", label: "Supplier bills", one: "bill", many: "bills", perm: "ap.post", list: "/ap/bills", group: "bill", max: 2000,
    note: "One row for each line. Rows with the same Bill number make one bill. Tax is worked out as usual, and they are saved as drafts until posted.",
    columns: [c("bill", "Bill", "EXAMPLE", { ...need, hint: "Any number. The same on every line of one bill", also: ["bill no", "bill number", "voucher no", "document no"] }), SUPPLIER, c("date", "Date", "2026-12-31", { ...need, ...day, hint: DATE, also: ["bill date", "invoice date"] }), c("no", "Supplier invoice no", "", { hint: "Blank uses the Bill number", also: ["invoice no", "invoice number", "supplier invoice number"] }), c("fbr", "FBR invoice no", "", { hint: "Needed to claim input tax", also: ["fbr no"] }), c("due", "Due date", "", { ...day, hint: "Blank uses the supplier's payment days" }),
      ITEM, TEXT, QTY, PRICE, KIND, TAX, ACC, c("wht", "Withholding type", "", { hint: "Blank uses the supplier's", also: ["wht", "withholding"] }), c("place", "Place of supply", "", { options: PROVINCE_LIST, hint: "Province. Blank uses the supplier's", also: ["province"] }), LOC, DEP, PRJ, c("notes", "Notes", "", { also: ["remarks"] })],
  },
  payments: {
    area: "Purchases", label: "Supplier payments", one: "payment", many: "payments", perm: "payment.create", list: "/ap/payments", group: "payment", again: true, max: 2000,
    note: "One row for each bill paid. Rows with the same Payment number make one payment. Withholding is worked out as usual, and each payment waits for approval.",
    columns: [c("payment", "Payment", "EXAMPLE", { ...need, hint: "Any number. The same on every row of one payment", also: ["payment no", "payment number", "voucher no"] }), SUPPLIER, c("date", "Date", "2026-12-31", { ...need, ...day, hint: DATE, also: ["payment date"] }), BANK, c("cheque", "Cheque or reference no", "", { also: ["cheque no", "instrument no", "reference"] }),
      c("bill", "Bill", "BILL-2027-000001", { ...line, ...need, hint: "Our bill number or the supplier's invoice number", also: ["bill no", "invoice", "invoice no", "supplier invoice no"] }), c("amount", "Amount", "", { ...line, hint: "Before withholding. Blank pays the whole bill", also: ["amount paid", "gross amount"] })],
  },
  orders: {
    area: "Purchases", label: "Purchase orders", one: "purchase order", many: "purchase orders", perm: "po.manage", list: "/ap/orders", group: "order", again: true, max: 2000,
    note: "One row for each line. Rows with the same Order number make one order. They are saved as drafts.",
    columns: [c("order", "Order", "EXAMPLE", { ...need, hint: "Any number. The same on every line of one order", also: ["order no", "po", "po no", "po number", "order number"] }), SUPPLIER, c("date", "Date", "2026-12-31", { ...need, ...day, hint: DATE, also: ["order date", "po date"] }), c("expected", "Expected on", "", { ...day, also: ["expected date", "delivery date"] }), ITEM, TEXT, QTY, PRICE, KIND, ACC, LOC, DEP, c("notes", "Notes", "", { also: ["remarks"] })],
  },
  claims: {
    area: "Purchases", label: "Expense claims", one: "claim", many: "claims", perm: "expense.enter", list: "/ap/expenses", group: "claim", again: true, max: 2000,
    note: "One row for each expense. Rows with the same Claim number make one claim. They are saved as drafts.",
    columns: [c("claim", "Claim", "EXAMPLE", { ...need, hint: "Any number. The same on every row of one claim", also: ["claim no", "claim number"] }), c("employee", "Employee", "Bilal Khan", { ...need, also: ["employee name", "name"] }), c("purpose", "Purpose", "Client visit, Lahore", { ...need, also: ["reason"] }), c("date", "Claim date", "2026-12-31", { ...need, ...day, hint: DATE, also: ["date"] }), DEP, PRJ,
      c("spent", "Spent on", "2026-12-28", { ...line, ...need, ...day, hint: DATE, also: ["expense date", "date spent"] }), c("category", "Category", "", { ...line, ...need, hint: "Expense category name", also: ["expense category"] }), c("text", "Details", "Taxi to client", { ...line, ...need, also: ["description", "particulars"] }), c("receipt", "Receipt no", "", { ...line, also: ["receipt"] }), c("amount", "Amount", "1500", { ...line, ...need })],
  },
  expenseCategories: {
    area: "Purchases", label: "Expense categories", one: "category", many: "categories", perm: "master.edit", list: "/ap/expenses/categories", note: "What staff may claim for, and the limits.",
    columns: [c("name", "Name", "EXAMPLE", { ...need, also: ["category"] }), c("account", "Expense account", "6200", { ...need, hint: "Account code", also: ["account", "account code"] }), c("limit", "Limit on one line", "", { hint: "Blank means no limit", also: ["limit"] }), c("above", "Receipt needed from", "", { hint: "Blank means never", also: ["receipt above"] })],
  },
  stock: {
    area: "Stock", label: "Stock entries", one: "stock entry", many: "stock entries", perm: "stock.manage", list: "/inv/entries", group: "entry", again: true, max: 2000,
    note: "Opening stock, adjustments, issues and transfers. One row for each item. Rows with the same Entry number make one entry. Transfers are posted at once; the others wait for approval.",
    columns: [c("entry", "Entry", "EXAMPLE", { ...need, hint: "Any number. The same on every row of one entry", also: ["entry no", "document no", "voucher no"] }), c("type", "Type", "Opening", { ...need, options: ["Opening","Adjustment","Issue","Transfer"], hint: "Opening, Adjustment, Issue or Transfer", also: ["entry type"] }), c("date", "Date", "2026-12-31", { ...need, ...day, hint: DATE }), { ...LOC, ...need, example: "KHI" }, c("to", "To location", "", { hint: "For a transfer", also: ["destination"] }),
      c("account", "Other account", "", { hint: "Account code. For an opening, blank means the value is already in the opening balances", also: ["account", "account code"] }), DEP, c("reason", "Reason", "Opening stock", { ...need, also: ["remarks", "notes"] }), { ...ITEM, ...need, hint: "Item code" }, c("qty", "Quantity", "10", { ...line, ...need, hint: "Use a minus sign to reduce stock in an adjustment", also: ["qty", "units"] }), c("cost", "Cost of one unit", "60000", { ...line, hint: "Needed for an opening", also: ["unit cost", "cost", "rate"] })],
  },
  boms: {
    area: "Stock", label: "Bills of materials", one: "bill of materials", many: "bills of materials", perm: "mfg.manage", list: "/mfg/boms", group: "product", max: 2000,
    note: "One row for each material. Rows with the same Finished item make one bill of materials.",
    columns: [c("product", "Finished item", "EXAMPLE", { ...need, hint: "Item code of what is made", also: ["product", "finished item code", "fg code"] }), c("makes", "One batch makes", "1", { ...need, also: ["output", "output quantity", "batch size"] }), c("material", "Material", "PUMP-01", { ...line, ...need, hint: "Item code", also: ["material code", "component", "raw material"] }), c("qty", "Quantity", "2", { ...line, ...need, also: ["qty"] }), c("scrap", "Scrap %", "", { ...line, also: ["wastage", "scrap"] }), c("cost", "Cost of one unit", "", { ...line, also: ["standard cost", "cost"] }), c("hours", "Labour hours", ""), c("labour", "Labour rate per hour", "", { also: ["labour rate"] }), c("overhead", "Overhead per hour", "", { also: ["overhead rate"] })],
  },
  banks: {
    area: "Cash", label: "Bank accounts", one: "bank account", many: "bank accounts", perm: "setup.manage", list: "/cm/banks", note: "Give each bank its own account in the chart of accounts, so it can be reconciled on its own.",
    columns: [c("name", "Name", "EXAMPLE", { ...need, also: ["account name", "account title"] }), c("bank", "Bank", "Meezan Bank", { also: ["bank name"] }), c("iban", "IBAN", "", { hint: "24 characters, starting with PK" }), c("account", "Ledger account", "1020", { ...need, hint: "Account code", also: ["gl account", "account code", "account"] }), c("currency", "Currency", "PKR", { hint: "Blank means PKR" })],
  },
  transfers: {
    area: "Cash", label: "Bank transfers", one: "transfer", many: "transfers", perm: "cm.manage", list: "/cm/transfers", posts: true, again: true, max: 2000, note: "Money moved between your own bank and cash accounts.",
    columns: [c("from", "From", "", { ...need, hint: "Bank account name, IBAN or account code", also: ["from account", "from bank"] }), c("to", "To", "", { ...need, hint: "Bank account name, IBAN or account code", also: ["to account", "to bank"] }), c("date", "Date", "2026-12-31", { ...need, ...day, hint: DATE, also: ["transfer date"] }), c("amount", "Amount", "100000", need), c("reference", "Reference", "EXAMPLE", { also: ["reference no", "cheque no"] })],
  },
  rates: {
    area: "Cash", label: "Exchange rates", one: "rate", many: "rates", perm: "fx.manage", list: "/cm/rates", max: 2000, note: "How many rupees one unit of a foreign currency buys.",
    columns: [c("currency", "Currency", "USD", { ...need, hint: "Three letters, such as USD" }), c("date", "Date", "2026-12-31", { ...need, ...day, hint: DATE, also: ["rate date"] }), c("rate", "Rate", "278.50", { ...need, also: ["exchange rate", "closing rate"] }), c("source", "Source", "EXAMPLE", { hint: "Where the rate comes from" })],
  },
  employees: {
    area: "People and projects", label: "Employees", one: "employee", many: "employees", perm: "payroll.manage", list: "/pay/employees", max: 2000, note: "Their details, bank account and starting salary.",
    columns: [c("code", "Employee no", "EXAMPLE", { ...need, also: ["employee code", "employee number", "code", "id"] }), c("name", "Name", "Bilal Khan", { ...need, also: ["employee name", "full name"] }), c("cnic", "CNIC", "", { also: ["cnic no", "nic"] }), c("designation", "Designation", "Accountant", { also: ["job title", "position"] }), DEP, LOC, c("join", "Joined on", "2026-07-01", { ...need, ...day, hint: DATE, also: ["joining date", "join date", "date of joining"] }), c("leave", "Left on", "", { ...day, also: ["leaving date"] }),
      c("basic", "Basic pay", "80000", { ...need, also: ["basic", "basic salary", "salary"] }), c("extras", "Other pay items", "", { hint: "Name and amount, separated by ; as in House rent 20000; Medical 5000", also: ["allowances"] }), c("from", "Salary from", "", { hint: "Month, like 2026-12. Blank means the joining month" }), c("bank", "Bank", "", { also: ["bank name"] }), c("iban", "IBAN", "", { hint: "24 characters, starting with PK", also: ["bank account", "account no"] }),
      c("eobi", "EOBI", "", { options: YES_NO, hint: "Yes or No" }), c("eobiNo", "EOBI no", ""), c("sessi", "Social security", "", { options: YES_NO, hint: "Yes or No", also: ["sessi", "pessi"] }), c("pfEmployee", "Provident fund, employee %", ""), c("pfEmployer", "Provident fund, company %", ""), c("gratuity", "Gratuity", "", { options: YES_NO, hint: "Yes or No" }),
      c("year", "Earlier tax year", "", { hint: "Tax year of the pay already received, such as 2027" }), c("taxable", "Earlier taxable pay", ""), c("taxPaid", "Earlier tax", ""), c("gratuityHeld", "Gratuity already set aside", "")],
  },
  departments: { area: "People and projects", label: "Departments", one: "department", many: "departments", perm: "setup.manage", list: "/setup/departments", note: "Used for cost reports on every entry.", columns: [c("code", "Code", "EXAMPLE", { ...need, hint: "2 to 10 letters or digits", also: ["department code"] }), c("name", "Name", "Marketing", { ...need, also: ["department", "department name"] })] },
  locations: { area: "People and projects", label: "Locations", one: "location", many: "locations", perm: "setup.manage", list: "/setup/locations", note: "Branches and sites. The province decides which tax authority applies to services from there.", columns: [c("code", "Code", "EXAMPLE", { ...need, hint: "2 to 10 letters or digits", also: ["location code", "branch code"] }), c("name", "Name", "Multan branch", { ...need, also: ["location", "branch"] }), c("province", "Province", "Punjab", { ...need, options: PROVINCE_LIST })] },
  projects: {
    area: "People and projects", label: "Projects", one: "project", many: "projects", perm: "project.manage", list: "/projects", note: "Costs and sales can then be tagged with the project.",
    columns: [c("code", "Code", "EXAMPLE", { ...need, hint: "Up to 20 characters", also: ["project code", "project no"] }), c("name", "Name", "Lahore office fit-out", { ...need, also: ["project", "project name"] }), { ...CUSTOMER, required: false, example: "" }, c("manager", "Manager", ""), DEP, c("start", "Starts", "2026-12-01", { ...need, ...day, hint: DATE, also: ["start date"] }), c("end", "Ends", "", { ...day, also: ["end date"] }), c("value", "Contract value", "", { also: ["value"] }), c("cost", "Expected cost", "", { also: ["forecast cost", "budget"] })],
  },
  timesheets: {
    area: "People and projects", label: "Timesheets", one: "entry", many: "entries", perm: "timesheet.enter", list: "/projects/time", again: true, max: 2000, note: "Hours worked on projects. Each entry waits for approval.",
    columns: [{ ...PRJ, ...need }, c("date", "Date", "2026-12-31", { ...need, ...day, hint: DATE, also: ["work date"] }), c("person", "Person", "Bilal Khan", { ...need, also: ["employee", "name", "employee name"] }), c("hours", "Hours", "8", need), c("rate", "Cost per hour", "", { also: ["cost rate", "rate"] }), c("billable", "Billable", "Yes", { options: YES_NO, hint: "Yes or No. Blank means Yes" }), c("note", "Note", "EXAMPLE", { also: ["notes", "description", "task"] })],
  },
} as const satisfies Record<string, UploadKind>;
export type DocKey = keyof typeof DOC_KINDS_UP;
