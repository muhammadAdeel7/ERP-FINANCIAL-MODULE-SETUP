import type { Lookups } from "@/lib/lookups";
import { today } from "@/lib/lookups";
import { saveOrderAction } from "@/app/enterprise-actions";
import type { getPurchaseOrder } from "@/domain/ap/purchase-orders";
import { D } from "@/domain/money";
import { LinesForm } from "./fields";
import { Card, Field } from "./ui";

export function OrderForm({ lk, order }: { lk: Lookups; order?: NonNullable<Awaited<ReturnType<typeof getPurchaseOrder>>> }) {
  const po = order?.po, opts = (xs: { id: number; name: string }[]) => <><option value="">None</option>{xs.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</>;
  return <Card><LinesForm action={saveOrderAction.bind(null, po?.id ?? null)} redirectTo="/ap/orders/{id}" submitLabel="Save order"
    accounts={lk.accounts.filter((a) => !a.isControl && !["liability", "equity", "revenue"].includes(a.class))}
    blank={{ itemId: "", description: "", kind: "", quantity: "1", unitPrice: "", accountId: "" }}
    initial={order?.lines.map(({ l }) => ({ itemId: String(l.itemId ?? ""), description: l.description, kind: l.kind, quantity: D(l.quantity).toString(), unitPrice: D(l.unitPrice).toString(), accountId: String(l.accountId) }))}
    columns={[{ key: "itemId", label: "Item (optional)", type: "select", width: "150px", options: lk.items.map((i) => ({ value: String(i.id), label: i.name })) }, { key: "description", label: "Description", width: "180px", placeholder: "Item name if left blank" }, { key: "kind", label: "Goods or service", type: "select", width: "120px", options: [{ value: "goods", label: "Goods" }, { value: "service", label: "Service" }] },
      { key: "accountId", label: "Charge to (item's account if blank)", type: "account", width: "220px" }, { key: "quantity", label: "Quantity", type: "amount", width: "90px" }, { key: "unitPrice", label: "Price before tax", type: "amount", width: "110px" }]}>
    <div className="grid grid-cols-1 gap-3 p-4 md:grid-cols-3">
      <Field label="Supplier"><select name="vendorId" required className="select" defaultValue={po?.vendorId ?? ""}><option value="">Choose…</option>{lk.vendors.map((v) => <option key={v.id} value={v.id}>{v.code} · {v.name}</option>)}</select></Field>
      <Field label="Order date"><input type="date" name="orderDate" required className="input" defaultValue={po?.orderDate ?? today()} /></Field>
      <Field label="Expected delivery"><input type="date" name="expectedDate" className="input" defaultValue={po?.expectedDate ?? ""} /></Field>
      <Field label="Department"><select name="departmentId" className="select" defaultValue={po?.departmentId ?? ""}>{opts(lk.departments)}</select></Field>
      <Field label="Location"><select name="locationId" className="select" defaultValue={po?.locationId ?? ""}>{opts(lk.locations)}</select></Field>
      <Field label="Notes"><input name="notes" className="input" defaultValue={po?.notes ?? ""} /></Field>
    </div></LinesForm></Card>;
}
