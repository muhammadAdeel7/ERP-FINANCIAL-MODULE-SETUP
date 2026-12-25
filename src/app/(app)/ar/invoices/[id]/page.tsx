import { Files } from "@/components/files";
import { RecordHistory } from "@/components/history";
import Link from "next/link";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { einvoiceSubmissions, parties } from "@/db/schema";
import { getCtx } from "@/lib/session";
import { getInvoice } from "@/domain/ar/invoices";
import { Card, Money, Notice, PageHeader, Status, fmtDate } from "@/components/ui";
import { ActionButton } from "@/components/client";
import { cancelInvoiceAction, postInvoiceAction, submitEInvoiceAction } from "@/app/actions";
import { D } from "@/domain/money";

const LABEL = { invoice: "Invoice", credit_note: "Credit note", debit_note: "Debit note" } as const;

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  const ctx = await getCtx();
  const data = await getInvoice(ctx, id);
  if (!data) notFound();
  const { invoice: inv, lines, taxes } = data;
  const [cust] = await ctx.db.select().from(parties).where(eq(parties.id, inv.customerId));
  const subs = await ctx.db.select().from(einvoiceSubmissions).where(eq(einvoiceSubmissions.invoiceId, id));
  const buyer = (inv.buyerSnapshot ?? cust) as Record<string, unknown>;
  const accepted = inv.einvoiceStatus === "accepted";
  return (
    <>
      <PageHeader title={`${LABEL[inv.docType]} ${inv.number}`}
        subtitle={<>{fmtDate(inv.invoiceDate)} · {cust.legalName} · <Status value={inv.status} />{inv.status === "posted" && <> · e-invoice <Status value={inv.einvoiceStatus} /></>}</>}
        actions={<>
          <Link className="btn" href={`/print/${inv.docType === "invoice" ? "invoice" : inv.docType === "credit_note" ? "credit-note" : "debit-note"}/${inv.id}`} target="_blank">Print / PDF</Link>
          {inv.status === "draft" && <Link className="btn" href={`/ar/invoices/${id}/edit`}>Edit</Link>}
          {inv.status === "draft" && <ActionButton action={postInvoiceAction.bind(null, id)} variant="primary">Post invoice</ActionButton>}
          {inv.status === "draft" && <ActionButton action={cancelInvoiceAction.bind(null, id, "Draft discarded")} variant="danger" confirm="Discard this draft?" redirectTo="/ar/invoices">Discard</ActionButton>}
          {inv.status === "posted" && !accepted && inv.einvoiceStatus !== "not_required" && <ActionButton action={submitEInvoiceAction.bind(null, id)} variant="primary">Submit to FBR</ActionButton>}
          {inv.status === "posted" && inv.docType === "invoice" && <Link className="btn" href={`/ar/invoices/new?type=credit_note&original=${id}`}>Credit note</Link>}
          {inv.status === "posted" && inv.docType === "invoice" && <Link className="btn" href={`/ar/invoices/new?type=debit_note&original=${id}`}>Debit note</Link>}
          {inv.status === "posted" && !accepted && <ActionButton action={cancelInvoiceAction.bind(null, id)} variant="danger" prompt="Reason for cancelling (the journal will be reversed):">Cancel</ActionButton>}
        </>} />

      {inv.status === "draft" && <div className="mb-4"><Notice tone="info">This {LABEL[inv.docType].toLowerCase()} is a draft. Check it, use Edit to change anything, then post it.</Notice></div>}
      {inv.taxOverrides && <div className="mb-4"><Notice>Tax was entered manually: {inv.taxOverrideReason}</Notice></div>}
      {inv.status === "posted" && inv.einvoiceStatus === "pending" && <div className="mb-4"><Notice>Posted to the ledger but not yet accepted by FBR. Month-end checklist item 1 stays open until it is.</Notice></div>}
      {inv.einvoiceStatus === "rejected" && <div className="mb-4"><Notice tone="bad">FBR rejected the last submission. See the response below, fix the master data and resubmit — the invoice itself cannot be edited.</Notice></div>}

      <div className="mb-4 grid grid-cols-1 gap-3 md:grid-cols-3">
        <Card title="Buyer (frozen at posting)"><dl className="grid grid-cols-[110px_1fr] gap-y-1 px-4 py-3 text-[13px]">
          <dt className="text-muted">Name</dt><dd>{String(buyer.legalName)}</dd>
          <dt className="text-muted">NTN / CNIC</dt><dd className="code">{String(buyer.ntn ?? buyer.cnic ?? "—")}</dd>
          <dt className="text-muted">STRN</dt><dd className="code">{String(buyer.strn ?? "—")}</dd>
          <dt className="text-muted">Registration</dt><dd>{buyer.isSalesTaxRegistered ? "Sales-tax registered" : "Unregistered"} · ATL {String(buyer.atlStatus)}</dd>
          <dt className="text-muted">Province</dt><dd className="capitalize">{String(buyer.province)}</dd>
        </dl></Card>
        <Card title="Document"><dl className="grid grid-cols-[120px_1fr] gap-y-1 px-4 py-3 text-[13px]">
          <dt className="text-muted">Transaction</dt><dd className="capitalize">{inv.txnType}</dd>
          <dt className="text-muted">Due date</dt><dd>{fmtDate(inv.dueDate)}</dd>
          <dt className="text-muted">Place of supply</dt><dd className="capitalize">{inv.placeOfSupply}</dd>
          {inv.originalInvoiceId && <><dt className="text-muted">Original</dt><dd><Link className="link" href={`/ar/invoices/${inv.originalInvoiceId}`}>Invoice #{inv.originalInvoiceId}</Link></dd></>}
          <dt className="text-muted">Journal</dt><dd>{inv.journalId ? <Link className="link" href={`/gl/journals/${inv.journalId}`}>View posting</Link> : "Not posted"}</dd>
        </dl></Card>
        <Card title="FBR digital invoice"><dl className="grid grid-cols-[110px_1fr] gap-y-1 px-4 py-3 text-[13px]">
          <dt className="text-muted">Status</dt><dd><Status value={inv.einvoiceStatus} /></dd>
          <dt className="text-muted">FBR number</dt><dd className="code break-all">{inv.fbrInvoiceNo ?? "—"}</dd>
          <dt className="text-muted">QR payload</dt><dd className="code break-all text-[11.5px]">{inv.qrPayload ?? "—"}</dd>
          <dt className="text-muted">Provider</dt><dd className="text-muted">Demo connection. The answer is simulated until FBR is set up</dd>
        </dl></Card>
      </div>

      <Card title="Lines" className="mb-4">
        <table className="table">
          <thead><tr><th>#</th><th>Description</th><th>Type</th><th>HS code</th><th>UoM</th><th className="num">Qty</th><th className="num">Unit price</th><th>Revenue account</th><th className="num">Amount</th></tr></thead>
          <tbody>{lines.map(({ line, account }) => (
            <tr key={line.id}><td>{line.lineNo}</td><td>{line.description}{line.retailPrice && <div className="text-[12px] text-muted">Retail price {line.retailPrice}</div>}</td>
              <td className="capitalize">{line.kind} · {line.taxCategory.replace("_", " ")}</td><td className="code">{line.hsCode}</td><td className="text-[12px]">{line.uom}</td>
              <td className="num">{Number(line.quantity)}</td><td className="num"><Money value={line.unitPrice} /></td><td className="text-[12px]"><span className="code">{account.code}</span> {account.name}</td><td className="num"><Money value={line.amount} /></td></tr>))}</tbody>
        </table>
      </Card>

      <Card title={inv.status === "draft" ? "Tax (calculated again at posting)" : "Tax lines (frozen with rule version)"} className="mb-4">
        {inv.status === "draft" ? <div className="px-4 py-3 text-[13px] text-muted">Draft total tax <Money value={inv.taxTotal} />. Exact tax lines are stored when the invoice is posted.</div> : (
          <table className="table">
            <thead><tr><th>Line</th><th>Code</th><th>Authority</th><th>Type</th><th className="num">Base</th><th className="num">Rate</th><th className="num">Tax</th><th>Reasons</th></tr></thead>
            <tbody>{taxes.map((t) => (
              <tr key={t.id}><td>{lines.find((l) => l.line.id === t.docLineId)?.line.lineNo}</td><td className="code">{t.taxCode} v{t.ruleVersion}</td><td>{t.jurisdiction}</td><td className="text-[12px]">{t.taxType.replace(/_/g, " ")}</td>
                <td className="num"><Money value={t.baseAmount} /></td><td className="num">{Number(t.rate)}%</td><td className="num"><Money value={t.amount} /></td><td className="text-[12px] text-muted">{(t.reasons as string[] | null)?.join(" · ")}</td></tr>))}</tbody>
          </table>)}
        <div className="flex justify-end gap-8 border-t border-line px-4 py-3 text-[13px]">
          <span>Subtotal <b className="num"><Money value={inv.subtotal} /></b></span><span>Tax <b className="num"><Money value={inv.taxTotal} /></b></span>
          <span>Total <b className="num text-[15px]"><Money value={inv.total} /></b></span>
          {inv.docType !== "credit_note" && inv.status === "posted" && <span>Open <b className="num"><Money value={D(inv.total).minus(inv.amountPaid).toFixed(2)} /></b></span>}
        </div>
      </Card>

      {subs.length > 0 && <Card title="E-invoice API log (request and response stored for audit)">
        {subs.map((s) => <div key={s.id} className="grid grid-cols-2 gap-3 p-4 text-[11.5px]">
          <div><div className="label">Request · {s.idempotencyKey}</div><pre className="code max-h-64 overflow-auto rounded bg-paper p-2">{JSON.stringify(s.request, null, 2)}</pre></div>
          <div><div className="label">Response · HTTP {s.httpStatus} · {s.outcome}</div><pre className="code max-h-64 overflow-auto rounded bg-paper p-2">{JSON.stringify(s.response, null, 2)}</pre></div>
        </div>)}
      </Card>}
      <Files ctx={ctx} entity="ar_invoice" id={id} />
      <RecordHistory ctx={ctx} entity="ar_invoice" id={id} />
    </>
  );
}
