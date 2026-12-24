import Link from "next/link";
import { notFound } from "next/navigation";
import { getCtx } from "@/lib/session";
import { today } from "@/lib/lookups";
import { can } from "@/domain/core/permissions";
import { D } from "@/domain/money";
import { DOC_KINDS, getStockDoc, type DocKind } from "@/domain/inv/docs";
import { approveStockDocAction, cancelStockDocAction, returnStockDocAction, reverseStockDocAction, saveCountAction, submitCountAction } from "@/app/enterprise-actions";
import { ActionButton, SubmitForm } from "@/components/client";
import { Files } from "@/components/files";
import { RecordHistory } from "@/components/history";
import { Card, Money, Notice, PageHeader, Status, fmtDate } from "@/components/ui";

const q = (v: string | null) => (v == null ? "—" : D(v).toString());

export default async function Entry({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id) || 0, ctx = await getCtx(), g = await getStockDoc(ctx, id); if (!g) notFound();
  const { d, lines } = g, kind = d.kind as DocKind, now = today(), mine = d.createdBy === ctx.userId, edit = can(ctx, "stock.manage"), waiting = d.status === "pending_approval", counting = d.status === "draft", posted = ["posted", "reversed"].includes(d.status);
  const cost = ["opening", "adjustment"].includes(kind), count = kind === "count", nrv = kind === "writedown";
  return (<>
    <PageHeader title={`${DOC_KINDS[kind]} ${d.number}`} subtitle={<>{fmtDate(d.docDate)}{g.location && ` · ${g.location}`}{g.toLocation && ` to ${g.toLocation}`} · prepared by {g.by}{g.approver && ` · approved by ${g.approver}`} · <Status value={d.status} /></>} actions={<>
      {waiting && can(ctx, "stock.approve") && !mine && <><ActionButton action={returnStockDocAction.bind(null, id)} prompt="What needs to change?">Send back</ActionButton><ActionButton variant="primary" action={approveStockDocAction.bind(null, id)}>Approve and post</ActionButton></>}
      {edit && (waiting || counting) && <ActionButton variant="danger" action={cancelStockDocAction.bind(null, id)} prompt="Reason for withdrawing this entry:">Withdraw</ActionButton>}
      {d.status === "posted" && can(ctx, "stock.approve") && <ActionButton variant="danger" action={reverseStockDocAction.bind(null, id, now < d.docDate ? d.docDate : now)} prompt="Reason for reversing (the journal is reversed too):">Reverse</ActionButton>}</>} />
    {waiting && mine && <div className="mb-4"><Notice tone="info">Waiting for another person to approve it. Nothing has changed in stock yet.</Notice></div>}
    <Card className="mb-4"><dl className="grid grid-cols-[150px_1fr] gap-y-1 px-4 py-3 text-[13px]"><dt className="text-muted">Reason</dt><dd>{d.reason}</dd>
      {g.account && <><dt className="text-muted">Other side</dt><dd><span className="code">{g.account.code}</span> {g.account.name}</dd></>}{kind === "opening" && !g.account && <><dt className="text-muted">Other side</dt><dd>Already in the opening balances, so no journal</dd></>}
      {g.source && <><dt className="text-muted">Delivery</dt><dd className="code">{g.source}</dd></>}{d.amount && <><dt className="text-muted">Amount to add</dt><dd>Rs <Money value={d.amount} />, shared by {d.method}</dd></>}
      <dt className="text-muted">Journal</dt><dd>{d.journalId ? <Link className="link code" href={`/gl/journals/${d.journalId}`}>{g.journal}</Link> : posted ? "None needed" : "Not posted"}</dd></dl></Card>
    {counting && edit ? <Card title="Count sheet"><SubmitForm action={saveCountAction.bind(null, id)} submitLabel="Save" className="pb-4 [&>div:last-child]:px-4" footer={<span className="text-[13px] text-muted">Leave an item blank if it was not counted.</span>}><table className="table"><thead><tr><th>Code</th><th>Item</th><th className="num">Records say</th><th className="num">Counted</th></tr></thead>
      <tbody>{lines.map(({ l, i }) => <tr key={l.id}><td className="code">{i.code}</td><td>{i.name}</td><td className="num">{q(l.systemQty)}</td><td className="w-40"><input name={`c_${l.id}`} aria-label={`Counted: ${i.name}`} inputMode="decimal" className="input num" defaultValue={l.quantity == null ? "" : q(l.quantity)} /></td></tr>)}</tbody></table></SubmitForm>
      <div className="flex justify-end border-t border-line p-4"><ActionButton variant="primary" action={submitCountAction.bind(null, id)} confirm="Send the saved count for approval?">Send saved count for approval</ActionButton></div></Card>
    : <Card title="Items"><div className="overflow-x-auto"><table className="table"><thead><tr><th>Code</th><th>Item</th>{count && <th className="num">Records say</th>}<th className="num">{count ? "Counted" : nrv ? "Held" : "Quantity"}</th>{count && <th className="num">Difference</th>}{cost && <th className="num">Cost of one</th>}{nrv && <th className="num">Can be sold for, each</th>}<th className="num">{nrv ? "Provision needed" : "Value"}</th></tr></thead>
      <tbody>{lines.map(({ l, i }) => <tr key={l.id}><td><Link className="link code" href={`/items/${i.id}`}>{i.code}</Link></td><td>{i.name}</td>{count && <td className="num">{q(l.systemQty)}</td>}<td className="num">{count && l.quantity == null ? "Not counted" : q(l.quantity)}</td>{count && <td className="num">{l.quantity == null ? "—" : D(l.quantity).minus(l.systemQty ?? 0).toString()}</td>}{cost && <td className="num">{l.unitCost ? <Money value={l.unitCost} /> : "Current cost"}</td>}{nrv && <td className="num"><Money value={l.unitCost!} /></td>}<td className="num">{l.value == null ? "—" : <Money value={l.value} />}</td></tr>)}</tbody></table></div></Card>}
    <Files ctx={ctx} entity="stock_doc" id={id} /><RecordHistory ctx={ctx} entity="stock_doc" id={id} />
  </>);
}
