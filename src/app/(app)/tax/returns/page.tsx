import Link from "next/link";
import { getCtx } from "@/lib/session";
import { formLookups } from "@/lib/lookups";
import { currentPeriod } from "@/domain/dashboard";
import { getTaxPeriodStatus } from "@/domain/gl/periods";
import { purchaseTaxRegister, salesTaxRegister, taxReconciliation } from "@/domain/reports";
import { settlementPosition } from "@/domain/tax/settlement";
import { can } from "@/domain/core/permissions";
import { D } from "@/domain/money";
import { Card, Money, Notice, PageHeader, Status, fmtDate } from "@/components/ui";
import { ActionButton } from "@/components/client";
import { advanceTaxPeriodAction, paySalesTaxAction, postSettlementAction, requestTaxUnlockAction } from "@/app/actions";
import { listApprovals } from "@/domain/approvals";

const JS = ["FBR", "SRB", "PRA", "KPRA", "BRA", "ICT"] as const;
type J = (typeof JS)[number];

export default async function Returns({ searchParams }: { searchParams: Promise<{ period?: string; j?: string }> }) {
  const sp = await searchParams;
  const ctx = await getCtx();
  const lk = await formLookups(ctx);
  const cur = await currentPeriod(ctx);
  const periodId = sp.period ? Number(sp.period) : cur.id;
  const j = (JS.includes(sp.j as J) ? sp.j : "FBR") as J;
  const [status, pos, rec, sales, purchases] = await Promise.all([
    getTaxPeriodStatus(ctx.db, ctx.companyId, periodId, j), settlementPosition(ctx, periodId, j), taxReconciliation(ctx, periodId, j),
    salesTaxRegister(ctx, periodId, j), purchaseTaxRegister(ctx, periodId, j),
  ]);
  const p = pos.period;
  const unlockWaiting = (await listApprovals(ctx, { status: "pending" })).some((x) => x.r.kind === "tax_unlock" && x.r.periodId === periodId && x.r.jurisdiction === j);
  const canFile = can(ctx, "tax.file");
  const recOk = rec.checks.every((c) => D(c.difference).isZero()) && rec.pendingEinvoices.length === 0;
  const q = (x: Record<string, string | number>) => "?" + new URLSearchParams({ period: String(periodId), j, ...Object.fromEntries(Object.entries(x).map(([k, v]) => [k, String(v)])) }).toString();
  return (<>
    <PageHeader title={`${j} sales tax return, ${p.name}`} subtitle="Every figure below is summed from posted documents and journals. Nothing is typed in." />
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <form className="flex items-center gap-2">
        <select name="period" defaultValue={periodId} className="select !w-auto">{lk.periods.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
        <select name="j" defaultValue={j} className="select !w-auto">{JS.map((x) => <option key={x}>{x}</option>)}</select>
        <button className="btn">Show</button>
      </form>
      <span className="ml-auto flex items-center gap-2 text-[13px]">Return status <Status value={status} /></span>
      {canFile && status === "open" && <ActionButton action={advanceTaxPeriodAction.bind(null, periodId, j, "in_preparation")}>Start preparation</ActionButton>}
      {canFile && status === "in_preparation" && <ActionButton action={advanceTaxPeriodAction.bind(null, periodId, j, "filed")} prompt="CPR (payment challan) number of the filed return:" variant="primary">Mark filed</ActionButton>}
      {canFile && status === "filed" && <ActionButton action={advanceTaxPeriodAction.bind(null, periodId, j, "locked")} confirm="Lock this return? It can be reopened later only with an administrator's approval.">Lock</ActionButton>}
      {canFile && (status === "filed" || status === "locked") && (unlockWaiting
        ? <Link href="/approvals" className="rounded-md bg-warn-soft px-2 py-1 text-[12px] text-warn">Unlock waiting for approval</Link>
        : <ActionButton action={requestTaxUnlockAction.bind(null, periodId, j)} prompt={`Ask to unlock the ${j} return for ${p.name}. Why does it need amending? An administrator must approve.`}>Ask to unlock</ActionButton>)}
    </div>

    <div className="mb-4 grid grid-cols-1 gap-3 md:grid-cols-2">
      <Card title="Pre-filing reconciliation">
        <table className="table"><thead><tr><th>Check</th><th className="num">Register</th><th className="num">Ledger</th><th className="num">Difference</th></tr></thead>
          <tbody>{rec.checks.map((c) => <tr key={c.name}><td>{c.name}</td><td className="num"><Money value={c.register} /></td><td className="num"><Money value={c.ledger} /></td>
            <td className={`num ${D(c.difference).isZero() ? "text-brand" : "font-semibold text-bad"}`}><Money value={c.difference} /></td></tr>)}</tbody></table>
        <div className="px-4 py-2 text-[12.5px]">{rec.pendingEinvoices.length ? <span className="text-warn">Not yet accepted by FBR: {rec.pendingEinvoices.join(", ")}</span> : <span className="text-muted">All invoices accepted or not required.</span>}</div>
        {!recOk && <div className="px-4 pb-3"><Notice>Resolve the differences above before filing.</Notice></div>}
      </Card>
      <Card title="Settlement (output − admissible input)">
        <table className="table"><tbody>
          {pos.outputs.map((o) => <tr key={o.code}><td><span className="code">{o.code}</span> {o.name}</td><td className="num"><Money value={o.amount.toFixed(2)} /></td></tr>)}
          {pos.inputs.map((o) => <tr key={o.code}><td><span className="code">{o.code}</span> {o.name} <span className="text-muted">(less)</span></td><td className="num">(<Money value={o.amount.toFixed(2)} />)</td></tr>)}
        </tbody><tfoot><tr><td>Net {D(pos.net).gte(0) ? "payable" : "refundable"}</td><td className="num"><Money value={D(pos.net).abs().toFixed(2)} /></td></tr></tfoot></table>
        {canFile && <div className="flex justify-end gap-2 px-4 py-3">
          <ActionButton action={postSettlementAction.bind(null, periodId, j)}>Post settlement journal</ActionButton>
          {D(pos.net).gt(0) && lk.banks[0] && <ActionButton variant="primary" prompt={`CPR number for paying ${j} Rs ${pos.net}:`} action={paySalesTaxAction.bind(null, { jurisdiction: j, periodId, bankAccountId: lk.banks[0].id, date: p.endDate < new Date().toISOString().slice(0, 10) ? new Date().toISOString().slice(0, 10) : p.endDate, amount: pos.net })}>Record payment</ActionButton>}
        </div>}
      </Card>
    </div>

    <Card title={`Sales register — ${j === "FBR" ? "Annexure-C data" : "provincial return data"} (${sales.rows.length} lines)`} className="mb-4"
      actions={<Link className="link text-[12.5px]" href={`/export/sales-register${q({})}`}>Export CSV</Link>}>
      <table className="table"><thead><tr><th>Document</th><th>Date</th><th>Buyer</th><th>NTN/CNIC</th><th>Buyer type</th><th>FBR no.</th><th>Code</th><th className="num">Rate</th><th className="num">Value</th><th className="num">Tax</th></tr></thead>
        <tbody>{sales.rows.map((r, i) => <tr key={i}><td className="code">{r.docNo}</td><td className="whitespace-nowrap">{fmtDate(r.date)}</td><td>{r.buyer}</td><td className="code">{r.buyerNtn}</td><td className="text-[12px]">{r.buyerType}</td>
          <td className="code text-[11.5px]">{r.fbrInvoiceNo ?? <Status value={r.einvoiceStatus} />}</td><td className="code">{r.taxCode}</td><td className="num">{Number(r.rate)}%</td><td className="num"><Money value={r.value} /></td><td className="num"><Money value={r.tax} /></td></tr>)}</tbody>
        <tfoot><tr><td colSpan={8}>Total</td><td className="num"><Money value={sales.totalValue} /></td><td className="num"><Money value={sales.totalTax} /></td></tr></tfoot></table>
    </Card>
    <Card title={`Purchase register (${purchases.rows.length} lines)`} actions={<Link className="link text-[12.5px]" href={`/export/purchase-register${q({})}`}>Export CSV</Link>}>
      <table className="table"><thead><tr><th>Document</th><th>Date</th><th>Supplier</th><th>NTN</th><th>Supplier inv.</th><th>FBR no.</th><th>Code</th><th className="num">Value</th><th className="num">Tax</th><th>Input</th></tr></thead>
        <tbody>{purchases.rows.map((r, i) => <tr key={i}><td className="code">{r.docNo}</td><td className="whitespace-nowrap">{fmtDate(r.date)}</td><td>{r.supplier}</td><td className="code">{r.supplierNtn}</td><td className="code">{r.supplierInvoiceNo}</td><td className="code text-[11.5px]">{r.supplierFbrInvoiceNo ?? "—"}</td>
          <td className="code">{r.taxCode}</td><td className="num"><Money value={r.value} /></td><td className="num"><Money value={r.tax} /></td><td className="text-[12px]">{r.reverseCharge ? "Reverse charge" : r.creditable ? "Claimed" : <span className="text-warn">Blocked</span>}</td></tr>)}</tbody>
        <tfoot><tr><td colSpan={8}>Total (creditable <Money value={purchases.creditableTax} />)</td><td className="num"><Money value={purchases.totalTax} /></td><td /></tr></tfoot></table>
    </Card>
  </>);
}
