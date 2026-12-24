import { Files } from "@/components/files";
import { RecordHistory } from "@/components/history";
import Link from "next/link";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { parties, whtCategories } from "@/db/schema";
import { getCtx } from "@/lib/session";
import { today } from "@/lib/lookups";
import { getBill } from "@/domain/ap/bills";
import { Card, Field, Money, Notice, PageHeader, Status, fmtDate } from "@/components/ui";
import { ActionButton, SubmitForm } from "@/components/client";
import { cancelBillAction, postBillAction } from "@/app/actions";
import { D } from "@/domain/money";
import { can } from "@/domain/core/permissions";
import { PRICE_TOLERANCE, getPurchaseOrder } from "@/domain/ap/purchase-orders";
import { acceptPriceAction, supplierReturnAction } from "@/app/enterprise-actions";

export default async function BillPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  const ctx = await getCtx();
  const data = await getBill(ctx, id);
  if (!data) notFound();
  const { bill: b, lines, taxes } = data;
  const [v] = await ctx.db.select().from(parties).where(eq(parties.id, b.vendorId));
  const [wc] = b.whtCategoryId ? await ctx.db.select().from(whtCategories).where(eq(whtCategories.id, b.whtCategoryId)) : [];
  const po = b.poId ? await getPurchaseOrder(ctx, b.poId) : null;
  const priceOff = b.status === "draft" && !b.matchApprovedBy && !!po && lines.some(({ line }) => { const o = po.lines.find((x) => x.l.id === line.poLineId)?.l; return o && D(line.unitPrice).minus(o.unitPrice).div(o.unitPrice).times(100).abs().gt(PRICE_TOLERANCE); });
  const warns = (b.validationWarnings as string[] | null) ?? [];
  return (
    <>
      <PageHeader title={`${b.docType === "bill" ? "Bill" : "Debit note"} ${b.number}`} subtitle={<>{fmtDate(b.billDate)} · {v.legalName} · supplier invoice {b.supplierInvoiceNo} · <Status value={b.status} /></>}
        actions={<>
          <Link className="btn" href={`/print/${b.docType === "bill" ? "bill" : "supplier-note"}/${b.id}`} target="_blank">Print / PDF</Link>
          {b.status === "draft" && b.docType === "bill" && <Link className="btn" href={`/ap/bills/${id}/edit`}>Edit</Link>}
          {priceOff && can(ctx, "po.approve") && b.createdBy !== ctx.userId && <ActionButton action={acceptPriceAction.bind(null, id)} prompt="Why is the price difference acceptable?">Accept price difference</ActionButton>}
          {b.status === "draft" && <ActionButton action={postBillAction.bind(null, id)} variant="primary">Post bill</ActionButton>}
          {b.status === "draft" && <ActionButton action={cancelBillAction.bind(null, id, "Draft discarded")} variant="danger" confirm="Discard this draft?" redirectTo="/ap/bills">Discard</ActionButton>}
          {b.status === "posted" && D(b.amountPaid).isZero() && <ActionButton action={cancelBillAction.bind(null, id)} variant="danger" prompt="Reason for cancelling (the journal will be reversed):">Cancel</ActionButton>}
          {b.status === "posted" && b.docType === "bill" && D(b.total).gt(b.amountPaid) && <Link className="btn btn-primary" href={`/ap/payments/new?vendor=${b.vendorId}`}>Pay</Link>}
        </>} />
      {b.status === "draft" && <div className="mb-4"><Notice tone="info">{b.docType === "bill" ? "This bill is a draft. Check it, use Edit to change anything, then post it." : "This debit note is a draft. Check it, then post it. To change it, discard it and enter it again from the bill."}</Notice></div>}
      {priceOff && <div className="mb-4"><Notice>The price differs from purchase order {po!.po.number} by more than {PRICE_TOLERANCE}%. An approver must accept it before the bill can be posted.</Notice></div>}
      {b.taxOverrides && <div className="mb-4"><Notice>Tax on this bill was entered manually: {b.taxOverrideReason}</Notice></div>}
      {warns.length > 0 && <div className="mb-4 space-y-1">{warns.map((w, i) => <Notice key={i}>⚠ {w}</Notice>)}</div>}
      <div className="mb-4 grid grid-cols-1 gap-3 md:grid-cols-3">
        <Card title="Supplier"><dl className="grid grid-cols-[110px_1fr] gap-y-1 px-4 py-3 text-[13px]">
          <dt className="text-muted">NTN / CNIC</dt><dd className="code">{v.ntn ?? v.cnic ?? "—"}</dd><dt className="text-muted">STRN</dt><dd className="code">{v.strn ?? "—"}</dd>
          <dt className="text-muted">Provincial reg.</dt><dd className="code">{v.provincialRegNo ? `${v.provincialAuthority} ${v.provincialRegNo}` : "—"}</dd>
          <dt className="text-muted">ATL</dt><dd><Status value={v.atlStatus} /> <span className="text-muted">checked {fmtDate(v.atlCheckedOn) || "never"}</span></dd>
          {v.isNonResident && <><dt className="text-muted">Residency</dt><dd>Non-resident (reverse charge)</dd></>}
        </dl></Card>
        <Card title="Document"><dl className="grid grid-cols-[120px_1fr] gap-y-1 px-4 py-3 text-[13px]">
          <dt className="text-muted">FBR invoice no.</dt><dd className="code">{b.supplierFbrInvoiceNo ?? "—"}</dd><dt className="text-muted">Due date</dt><dd>{fmtDate(b.dueDate)}</dd>
          {po && <><dt className="text-muted">Purchase order</dt><dd><Link className="link code" href={`/ap/orders/${po.po.id}`}>{po.po.number}</Link></dd></>}
          <dt className="text-muted">Withholding</dt><dd>{wc ? `${wc.section} ${wc.name}` : "None"}</dd>
          <dt className="text-muted">Journal</dt><dd>{b.journalId ? <Link className="link" href={`/gl/journals/${b.journalId}`}>View posting</Link> : "Not posted"}</dd>
        </dl></Card>
        <Card title="Amounts"><dl className="grid grid-cols-[120px_1fr] gap-y-1 px-4 py-3 text-[13px]">
          <dt className="text-muted">Subtotal</dt><dd className="num text-left"><Money value={b.subtotal} /></dd><dt className="text-muted">Tax to vendor</dt><dd className="num text-left"><Money value={b.taxTotal} /></dd>
          <dt className="text-muted">Payable</dt><dd className="num text-left font-semibold"><Money value={b.total} /></dd><dt className="text-muted">Paid / settled</dt><dd className="num text-left"><Money value={b.amountPaid} /></dd>
        </dl></Card>
      </div>
      <Card title="Lines" className="mb-4"><table className="table">
        <thead><tr><th>#</th><th>Description</th><th>Type</th><th>Account</th><th className="num">Qty</th><th className="num">Unit price</th><th className="num">Amount</th></tr></thead>
        <tbody>{lines.map(({ line, account }) => <tr key={line.id}><td>{line.lineNo}</td><td>{line.description}</td><td className="capitalize">{line.kind} · {line.taxCategory.replace("_", " ")}</td><td className="text-[12px]"><span className="code">{account.code}</span> {account.name}</td><td className="num">{Number(line.quantity)}</td><td className="num"><Money value={line.unitPrice} /></td><td className="num"><Money value={line.amount} /></td></tr>)}</tbody>
      </table></Card>
      {b.status !== "draft" && <Card title="Tax lines (frozen with rule version)"><table className="table">
        <thead><tr><th>Code</th><th>Authority</th><th className="num">Base</th><th className="num">Rate</th><th className="num">Tax</th><th>Treatment</th><th>Reasons</th></tr></thead>
        <tbody>{taxes.map((t) => <tr key={t.id}><td className="code">{t.taxCode} v{t.ruleVersion}</td><td>{t.jurisdiction}</td><td className="num"><Money value={t.baseAmount} /></td><td className="num">{Number(t.rate)}%</td><td className="num"><Money value={t.amount} /></td>
          <td className="text-[12px]">{t.isReverseCharge ? "Reverse charge" : t.creditable ? "Input claimed" : <span className="text-warn">Not creditable</span>}</td><td className="text-[12px] text-muted">{(t.reasons as string[] | null)?.join(" · ")}</td></tr>)}</tbody>
      </table></Card>}
      {b.status === "posted" && b.docType === "bill" && can(ctx, "ap.post") && D(b.total).gt(b.amountPaid) && <details className="mt-4"><summary className="link cursor-pointer text-[13px]">Return goods or record a price reduction</summary><Card className="mt-2"><SubmitForm action={supplierReturnAction.bind(null, id)} submitLabel="Create draft debit note" redirectTo="/ap/bills/{id}" className="p-4">
        <div className="mb-3 grid grid-cols-1 gap-3 md:grid-cols-3"><Field label="Date"><input type="date" name="date" required className="input" defaultValue={today()} /></Field><Field label="Supplier's credit note number"><input name="noteNo" required className="input" /></Field>
          <Field label="What happened"><select name="effect" className="select"><option value="goods">Goods went back to the supplier</option><option value="price">Only the price was reduced</option></select></Field></div>
        <table className="table"><thead><tr><th>Line</th><th className="num">Billed</th><th className="num">Quantity</th><th className="num">Price or reduction, each</th></tr></thead><tbody>{lines.map(({ line }) => <tr key={line.id}><td>{line.description}</td><td className="num">{Number(line.quantity)}</td><td><input name={`q_${line.id}`} aria-label={`Quantity: ${line.description}`} inputMode="decimal" className="input num" /></td><td><input name={`p_${line.id}`} aria-label={`Price: ${line.description}`} inputMode="decimal" className="input num" defaultValue={Number(line.unitPrice)} /></td></tr>)}</tbody></table></SubmitForm></Card></details>}
      <Files ctx={ctx} entity="ap_bill" id={id} />
      <RecordHistory ctx={ctx} entity="ap_bill" id={id} />
    </>
  );
}
