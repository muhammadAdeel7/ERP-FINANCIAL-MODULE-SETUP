/** What can be uploaded, and the columns of each. Plain data: the screen and the server both use it. */
import type { Permission } from "../core/permissions";
import { DOC_KINDS_UP } from "./doc-kinds";
import { GOODS_SERVICE, PROVINCE_LIST, TAX_LIST, YES_NO } from "./lists";

export type UploadColumn = { key: string; label: string; required?: boolean; hint?: string; example: string; /** Other headings that mean the same, in lower case. */ also?: string[];
  type?: "date" | "number"; /** The usual answers, offered as a list in the Excel template. */ options?: readonly string[]; /** Differs from row to row within one document; the other columns belong to the document as a whole. */ line?: boolean };
export type UploadKind = {
  area: string; label: string; one: string; many: string; perm: Permission; list: string; note: string; columns: UploadColumn[];
  /** The column whose value ties the rows of one document together. */ group?: string;
  /** Posted to the ledger at once, so an upload cannot be undone as a whole. */ posts?: boolean;
  /** Posted to the ledger at once without approval; Undo reverses each one. */ direct?: boolean;
  /** Nothing in a row tells whether it is already here, so the same file is refused a second time. */ again?: boolean;
  max?: number; /** More example rows for the template. */ more?: Record<string, string>[];
};

const PARTY: UploadColumn[] = [
  { key: "code", label: "Code", required: true, hint: "Up to 20 letters or digits, different for each", example: "EXAMPLE", also: ["customer code", "supplier code", "vendor code", "party code", "account code", "id", "customer id", "supplier id", "vendor id", "customer no", "supplier no", "vendor no"] },
  { key: "name", label: "Name", required: true, hint: "The registered name", example: "Karachi Traders (Pvt) Ltd", also: ["legal name", "customer name", "supplier name", "vendor name", "party name", "company name", "customer", "supplier", "vendor"] },
  { key: "province", label: "Province", required: true, options: PROVINCE_LIST, hint: "Sindh, Punjab, KP, Balochistan, Islamabad, GB, AJK or Foreign", example: "Sindh", also: ["state", "region"] },
  { key: "type", label: "Type", options: ["Company","AOP","Individual"], hint: "Company, AOP or Individual. Blank means Company", example: "Company", also: ["registration type", "business type", "entity type"] },
  { key: "ntn", label: "NTN", hint: "Like 1234567-8", example: "1234567-8", also: ["ntn no", "ntn number"] },
  { key: "strn", label: "STRN", hint: "13 digits. Filled in means registered for sales tax", example: "3277876123456", also: ["strn no", "strn number", "gst no", "gst number", "sales tax no", "sales tax number", "sales tax registration no"] },
  { key: "cnic", label: "CNIC", hint: "Like 42101-1234567-1. An individual needs this or an NTN", example: "", also: ["cnic no", "cnic number", "nic"] },
  { key: "atl", label: "Tax filer", options: ["Active","Inactive"], hint: "Active, Inactive or blank if not checked", example: "Active", also: ["atl", "atl status", "filer", "filer status", "active taxpayer"] },
  { key: "authority", label: "Provincial tax authority", options: ["SRB","PRA","KPRA","BRA","ICT"], hint: "SRB, PRA, KPRA, BRA or ICT", example: "SRB", also: ["provincial authority"] },
  { key: "regNo", label: "Provincial registration no", example: "S1234567-8", also: ["provincial reg no", "provincial registration number", "srb no", "pra no"] },
  { key: "days", label: "Payment days", hint: "Days allowed to pay. Blank means 30", example: "30", also: ["payment terms", "credit days", "terms", "payment terms days"] },
  { key: "email", label: "Email", example: "accounts@example.com", also: ["e mail", "email address"] },
  { key: "phone", label: "Phone", example: "021-1234567", also: ["phone no", "phone number", "mobile", "mobile no", "contact no", "telephone", "tel"] },
  { key: "address", label: "Address", example: "12 Shahrah-e-Faisal, Karachi", also: ["billing address", "street address"] },
];
const after = (key: string, extra: UploadColumn) => PARTY.flatMap((c) => (c.key === key ? [c, extra] : [c]));

export const UPLOAD_KINDS = {
  accounts: {
    area: "Ledger", label: "Chart of accounts", one: "account", many: "accounts", perm: "setup.manage", list: "/gl/accounts",
    note: "The standard accounts are already here, so upload only the extra ones you need. The first digit sets the kind: 1 assets, 2 liabilities, 3 equity, 4 revenue, 5 cost of sales, 6 operating expenses, 7 other income and expenses, 8 taxation.",
    columns: [
      { key: "code", label: "Code", required: true, hint: "4 to 10 digits. Use a number close to similar accounts, such as 1035 for another bank", example: "EXAMPLE", also: ["account code", "account no", "account number", "gl code", "number"] },
      { key: "name", label: "Name", required: true, example: "HBL current account", also: ["account name", "account title", "title", "account", "description"] },
      { key: "category", label: "Category", hint: "As shown in Chart of accounts. Blank takes it from the nearest number", example: "Cash and bank", also: ["account category", "group", "account group"] },
      { key: "side", label: "Normal side", options: ["Debit","Credit"], hint: "Debit or Credit. Blank follows the category", example: "Debit", also: ["normal balance", "nature", "dr cr", "balance type"] },
      { key: "notes", label: "Notes", example: "", also: ["remarks", "comments"] },
    ],
  },
  customers: { area: "Sales", label: "Customers", one: "customer", many: "customers", perm: "master.edit", list: "/parties?type=customer", note: "Upload customers before their unpaid invoices.",
    columns: after("days", { key: "limit", label: "Credit limit", hint: "Blank means no limit", example: "500000", also: ["credit amount", "limit"] }) },
  suppliers: { area: "Purchases", label: "Suppliers", one: "supplier", many: "suppliers", perm: "master.edit", list: "/parties?type=vendor", note: "Upload suppliers before their unpaid bills.",
    columns: after("atl", { key: "wht", label: "Withholding type", options: ["WHT_GOODS","WHT_SERVICES","WHT_CONTRACTS","WHT_RENT","WHT_PROF"], hint: "WHT_GOODS, WHT_SERVICES, WHT_CONTRACTS, WHT_RENT or WHT_PROF", example: "WHT_GOODS", also: ["wht", "wht category", "withholding", "withholding category", "wht type"] }) },
  items: {
    area: "Stock", label: "Items", one: "item", many: "items", perm: "master.edit", list: "/items",
    note: "This adds the items only. How many you hold comes later, with opening stock.",
    columns: [
      { key: "code", label: "Code", required: true, hint: "Up to 30 characters, different for each", example: "EXAMPLE", also: ["item code", "product code", "sku", "item no", "id"] },
      { key: "name", label: "Name", required: true, example: "Industrial water pump", also: ["item name", "product name", "description", "item", "product"] },
      { key: "kind", label: "Goods or service", required: true, options: GOODS_SERVICE, hint: "Goods or Service", example: "Goods", also: ["type", "item type", "kind"] },
      { key: "uom", label: "Unit", hint: "Blank means Numbers, pieces, units", example: "Numbers, pieces, units", also: ["uom", "unit of measure"] },
      { key: "hs", label: "HS code", example: "8413.7010", also: ["hs", "hscode", "pct code"] },
      { key: "tax", label: "Sales tax", options: TAX_LIST, hint: "Standard, Reduced, Zero rated, Exempt, Retail price or Special. Blank means Standard", example: "Standard", also: ["tax category", "tax type", "sales tax category"] },
      { key: "price", label: "Selling price", hint: "Before tax", example: "100000", also: ["price", "sale price", "sales price", "rate", "default price"] },
      { key: "retail", label: "Printed retail price", hint: "Needed when Sales tax is Retail price", example: "", also: ["retail price", "mrp"] },
      { key: "sales", label: "Sales account", hint: "Account code, such as 4000", example: "4000", also: ["revenue account", "income account"] },
      { key: "purchase", label: "Purchase account", hint: "Account code, for items not kept in stock", example: "", also: ["expense account"] },
      { key: "stocked", label: "Keep in stock", options: YES_NO, hint: "Yes or No. Blank means No", example: "Yes", also: ["stocked", "stock item", "track stock"] },
      { key: "stock", label: "Stock account", hint: "Blank means 1330 Trading goods", example: "1330", also: ["inventory account"] },
      { key: "costing", label: "Costing", options: ["Average","FIFO"], hint: "Average or FIFO. Blank means Average", example: "Average", also: ["costing method", "valuation method"] },
      { key: "reorder", label: "Reorder level", example: "5", also: ["reorder point", "minimum stock", "min stock"] },
    ],
  },
  ...DOC_KINDS_UP,
} as const satisfies Record<string, UploadKind>;
/** Lists saved in bulk by index.ts; everything else goes through its own service. */
export type ListKey = "accounts" | "customers" | "suppliers" | "items";
export const isList = (k: string): k is ListKey => ["accounts", "customers", "suppliers", "items"].includes(k);
export const AREAS = ["Ledger", "Sales", "Purchases", "Stock", "Cash", "People and projects", "Registers"];

export const MAX_ROWS = 5000;
/** For each column, which heading of the file holds it (counted from 0). */
export type Mapping = Record<string, number>;

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/** Match the file's headings to our columns by name. Whatever is not recognised is left for the person to choose. */
export function matchColumns(def: UploadKind, head: string[]): Mapping {
  const names = head.map(plain), used = new Set<number>(), out: Mapping = {};
  const take = (key: string, names2: string[]) => { if (key in out) return; const i = names.findIndex((h, x) => h && !used.has(x) && names2.includes(h)); if (i >= 0) { out[key] = i; used.add(i); } };
  const cols = def.columns;
  for (const c of cols) take(c.key, [plain(c.label)]);
  for (const c of cols) for (const a of c.also ?? []) take(c.key, [a]);
  return out;
}
