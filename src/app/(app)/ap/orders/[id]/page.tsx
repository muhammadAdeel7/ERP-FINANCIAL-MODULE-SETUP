import Link from "next/link";
import { notFound } from "next/navigation";
import { getCtx } from "@/lib/session";
import { formLookups, today } from "@/lib/lookups";
import { can } from "@/domain/core/permissions";
import { getPurchaseOrder, orderFunds } from "@/domain/ap/purchase-orders";
import { D } from "@/domain/money";
import type { Tx } from "@/db/client";
import { approveOrderAction, billOrderAction, closeOrderAction, receiveAction, returnOrderAction, reverseReceiptAction, submitOrderAction } from "@/app/enterprise-actions";
import { ActionButton, SubmitForm } from "@/components/client";
import { Files } from "@/components/files";
import { RecordHistory } from "@/components/history";
import { Card, Field, Money, Notice, PageHeader, Status, fmtDate } from "@/components/ui";

export default async function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id) || 0, ctx = await getCtx(), data = await getPurchaseOrder(ctx, id); if (!data) notFound();
  const { po, vendor, by, lines, receipts, bills } = data, edit = can(ctx, "po.manage"), decide = can(ctx, "po.approve") && po.status === "pending_approval" && po.createdBy !== ctx.userId, now = today();
  const funds = ["draft", "pending_approval"].includes(po.status) ? await orderFunds(ctx.db as unknown as Tx, ctx, id) : [];
  const toReceive = lines.some(({ l }) => D(l.receivedQty).lt(l.quantity)), toBill = lines.some(({ l }) => D(l.receivedQty).gt(l.billedQty));
  const lk = await formLookups(ctx), needsPlace = !po.locationId && lines.some(({ l }) => lk.items.find((i) => i.id === l.itemId)?.stocked);
  return (<>
    <PageHeader title={`Purchase order ${po.number}`} subtitle={<>{vendor.legalName} · {fmtDate(po.orderDate)}{po.expectedDate && ` · expected ${fmtDate(po.expectedDate)}`} · prepared by {by} · <Status value={po.status} /></>} actions={<>
      {edit && po.status === "draft" && <><Link className="btn" href={`/ap/orders/${id}/edit`}>Edit</Link><ActionButton variant="primary" action={submitOrderAction.bind(null, id)}>Submit for approval</ActionButton></>}
      {decide && <><ActionButton action={returnOrderAction.bind(null, id)} prompt="What needs to change?">Send back</ActionButton><ActionButton variant="primary" action={approveOrderAction.bind(null, id)}>Approve</ActionButton></>}
      {edit && !["closed", "cancelled"].includes(po.status) && <ActionButton variant="danger" action={closeOrderAction.bind(null, id)} prompt="Reason for closing or cancelling this order:">{receipts.some((r) => r.r.status === "posted") ? "Close order" : "Cancel order"}</ActionButton>}</>} />
    {funds.filter((f) => f.over).map((f) => <div key={f.account} className="mb-3"><Notice tone={f.control === "block" ? "bad" : "warn"}>Over budget: {f.account} needs Rs <Money value={f.needed} /> and has Rs <Money value={f.available} /> left.{f.control === "block" && " It cannot be approved until the budget is changed."}</Notice></div>)}
    {po.notes && <p className="mb-4 text-[13px]">{po.notes}</p>}
    <Card title="Lines"><div className="overflow-x-auto"><table className="table"><thead><tr><th>#</th><th>Description</th><th>Charge to</th><th className="num">Ordered</th><th className="num">Received</th><th className="num">Billed</th><th className="num">Price</th><th className="num">Amount</th></tr></thead>
      <tbody>{lines.map(({ l, a }) => <tr key={l.id}><td className="text-muted">{l.lineNo}</td><td>{l.description}</td><td><span className="code text-muted">{a.code}</span> {a.name}</td><td className="num">{D(l.quantity).toString()}</td><td className="num">{D(l.receivedQty).toString()}</td><td className="num">{D(l.billedQty).toString()}</td><td className="num">{D(l.unitPrice).toString()}</td><td className="num"><Money value={D(l.quantity).times(l.unitPrice).toFixed(2)} /></td></tr>)}
        <tr><td colSpan={7} className="font-semibold">Total before tax</td><td className="num font-semibold"><Money value={po.total} /></td></tr></tbody></table></div></Card>
    {edit && po.status === "approved" && toReceive && <Card className="mt-4" title="Receive goods or services"><SubmitForm action={receiveAction.bind(null, id)} submitLabel="Record receipt" resetOnSuccess className="p-4"><div className="grid grid-cols-1 gap-3 md:grid-cols-3">
      <Field label="Date received"><input type="date" name="date" required className="input" defaultValue={now} /></Field><Field label="Delivery note number"><input name="deliveryNote" className="input" /></Field>{needsPlace && <Field label="Location the goods are kept at"><select name="locationId" required className="select" defaultValue=""><option value="">Choose…</option>{lk.locations.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>}
      {lines.filter(({ l }) => D(l.receivedQty).lt(l.quantity)).map(({ l }) => <Field key={l.id} label={`${l.description}: ${D(l.quantity).minus(l.receivedQty).toString()} to come`}><input name={`q_${l.id}`} inputMode="decimal" className="input num" placeholder="0" /></Field>)}</div></SubmitForm></Card>}
    {can(ctx, "ap.post") && ["approved", "closed"].includes(po.status) && toBill && <Card className="mt-4" title="Enter the supplier's bill"><SubmitForm action={billOrderAction.bind(null, id)} submitLabel="Create draft bill" redirectTo="/ap/bills/{id}" className="p-4"><p className="mb-3 text-[13px] text-muted">Everything received and not yet billed is copied to a draft bill at the order price. Check it against the supplier&apos;s invoice before posting.</p><div className="grid grid-cols-1 gap-3 md:grid-cols-3">
      <Field label="Bill date"><input type="date" name="billDate" required className="input" defaultValue={now} /></Field><Field label="Supplier's invoice number"><input name="supplierInvoiceNo" required className="input" /></Field><Field label="FBR invoice number (optional)"><input name="supplierFbrInvoiceNo" className="input" /></Field></div></SubmitForm></Card>}
    {receipts.length > 0 && <Card className="mt-4" title="Receipts"><table className="table"><thead><tr><th>Receipt</th><th>Date</th><th>Delivery note</th><th className="num">Value</th><th>Status</th><th /></tr></thead><tbody>{receipts.map(({ r, value }) => <tr key={r.id}><td>{r.journalId ? <Link className="link code" href={`/gl/journals/${r.journalId}`}>{r.number}</Link> : <span className="code">{r.number}</span>}</td><td>{fmtDate(r.receiptDate)}</td><td>{r.deliveryNote}</td><td className="num"><Money value={value} /></td><td><Status value={r.status} /></td>
      <td className="text-right">{edit && r.status === "posted" && <ActionButton action={reverseReceiptAction.bind(null, r.id, now < r.receiptDate ? r.receiptDate : now)} prompt="Reason for returning these goods:">Return</ActionButton>}</td></tr>)}</tbody></table></Card>}
    {bills.length > 0 && <Card className="mt-4" title="Bills"><table className="table"><tbody>{bills.map((b) => <tr key={b.id}><td><Link className="link code" href={`/ap/bills/${b.id}`}>{b.number}</Link></td><td>{b.supplierInvoiceNo}</td><td>{fmtDate(b.billDate)}</td><td className="num"><Money value={b.total} /></td><td><Status value={b.status} /></td></tr>)}</tbody></table></Card>}
    <Files ctx={ctx} entity="purchase_order" id={id} /><RecordHistory ctx={ctx} entity="purchase_order" id={id} />
  </>);
}
