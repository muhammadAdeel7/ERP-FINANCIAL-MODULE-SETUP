import type { items } from "@/db/schema";
import type { Lookups } from "@/lib/lookups";
import { D } from "@/domain/money";
import { saveItemAction } from "@/app/enterprise-actions";
import { SubmitForm } from "./client";
import { AccountField } from "./fields";
import { Card, Field } from "./ui";

const TAX = [["standard", "Standard rate"], ["reduced", "Reduced rate"], ["zero_rated", "Zero rated"], ["exempt", "Exempt"], ["retail_price", "Taxed on retail price (Third Schedule)"], ["special_procedure", "Special procedure"]];
const num = (v: string | null | undefined) => (v == null ? "" : D(v).toString());

export function ItemForm({ lk, item, moved }: { lk: Lookups; item?: typeof items.$inferSelect; moved?: boolean }) {
  const open = lk.accounts.filter((a) => !a.isControl), stock = open.filter((a) => (a.code >= "1300" && a.code < "1340") || a.code === "1360");
  return <Card title={item ? "Details" : undefined}><SubmitForm action={saveItemAction.bind(null, item?.id ?? null)} submitLabel="Save item" redirectTo={item ? undefined : "/items/{id}"} className="p-4">
    <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
      <Field label="Code"><input name="code" required maxLength={30} className="input" defaultValue={item?.code} /></Field>
      <Field label="Name"><input name="name" required className="input" defaultValue={item?.name} /></Field>
      <Field label="Type"><select name="kind" className="select" defaultValue={item?.kind ?? "goods"}><option value="goods">Goods</option><option value="service">Service</option></select></Field>
      <Field label="Unit of measure"><input name="uom" className="input" defaultValue={item?.uom ?? "Numbers, pieces, units"} /></Field>
      <Field label="HS code"><input name="hsCode" maxLength={15} className="input" defaultValue={item?.hsCode ?? ""} /></Field>
      <Field label="Sales tax"><select name="taxCategory" className="select" defaultValue={item?.taxCategory ?? "standard"}>{TAX.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
      <Field label="Selling price before tax"><input name="defaultPrice" inputMode="decimal" className="input num" defaultValue={num(item?.defaultPrice)} /></Field>
      <Field label="Printed retail price"><input name="retailPrice" inputMode="decimal" className="input num" defaultValue={num(item?.retailPrice)} /></Field>
      <Field label="Status"><select name="active" className="select" defaultValue={item && !item.isActive ? "no" : "yes"}><option value="yes">In use</option><option value="no">Not in use</option></select></Field>
      <Field label="Sales account"><AccountField name="revenueAccountId" accounts={open.filter((a) => a.class === "revenue")} defaultValue={item?.revenueAccountId ?? ""} /></Field>
      <Field label="Purchase account (when not kept in stock)"><AccountField name="expenseAccountId" accounts={open.filter((a) => ["asset", "cost_of_sales", "operating_expense", "other"].includes(a.class))} defaultValue={item?.expenseAccountId ?? ""} /></Field>
    </div>
    <h3 className="mb-2 mt-5 text-[14px] font-semibold">Stock</h3>
    <label className="mb-3 flex items-center gap-2 text-[13px]"><input type="checkbox" name="stocked" defaultChecked={item?.stocked} />Count and value this item in stock (goods only)</label>
    <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
      <Field label="Stock account">{moved && <input type="hidden" name="inventoryAccountId" value={item?.inventoryAccountId ?? ""} />}<select name={moved ? undefined : "inventoryAccountId"} disabled={moved} className="select" defaultValue={item?.inventoryAccountId ?? ""}><option value="">Choose…</option>{stock.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}</select></Field>
      <Field label="Costing method">{moved && <input type="hidden" name="costing" value={item?.costing} />}<select name={moved ? undefined : "costing"} disabled={moved} className="select" defaultValue={item?.costing ?? "average"}><option value="average">Average cost</option><option value="fifo">First in, first out</option></select></Field>
      <Field label="Cost of sales account"><AccountField name="cogsAccountId" accounts={open.filter((a) => ["cost_of_sales", "operating_expense"].includes(a.class))} defaultValue={item?.cogsAccountId ?? open.find((a) => a.code === "5000")?.id ?? ""} /></Field>
      <Field label="Reorder when stock falls to"><input name="reorderLevel" inputMode="decimal" className="input num" defaultValue={num(item?.reorderLevel)} /></Field>
    </div>
    {moved && <p className="mt-2 text-[12.5px] text-muted">The stock account and costing method are fixed once stock has moved.</p>}
  </SubmitForm></Card>;
}
