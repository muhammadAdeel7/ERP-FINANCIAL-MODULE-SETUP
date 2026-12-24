import Link from "next/link";
import { notFound } from "next/navigation";
import { getCtx } from "@/lib/session";
import { today } from "@/lib/lookups";
import { can } from "@/domain/core/permissions";
import { DomainError } from "@/domain/core/errors";
import { METHODS, getContract } from "@/domain/ar/contracts";
import { billContractAction, cancelContractAction, modifyContractAction, progressAction, recogniseAction } from "@/app/module-actions";
import { ActionButton } from "@/components/client";
import { Files } from "@/components/files";
import { RecordHistory } from "@/components/history";
import { FormCard, Inp, Stats, Tbl } from "@/components/kit";
import { Card, Money, PageHeader, Stat, Status, fmtDate } from "@/components/ui";

const KIND: Record<string, string> = { recognise: "Revenue recognised", modify: "Contract changed", cancel: "Cancelled" };
export default async function Contract({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await getCtx(), id = Number((await params).id) || 0, now = today(), x = await getContract(ctx, id, now).catch((e) => { if (e instanceof DomainError) notFound(); throw e; }), { c } = x, edit = can(ctx, "revenue.manage"), key = `${x.entries.length}-${x.invoices.length}`;
  return (<>
    <PageHeader title={`${c.number} ${c.name}`} subtitle={<>{x.customer} · {fmtDate(c.startDate)} to {fmtDate(c.endDate)} · <Status value={c.status} /></>} actions={<><Link className="btn" href="/ar/contracts">All contracts</Link>{edit && c.status === "active" && <ActionButton variant="danger" action={cancelContractAction.bind(null, id)} prompt="Why is the contract ending?">End early</ActionButton>}</>} />
    <Stats><Stat label="Contract price" value={<Money value={c.price} />} hint={<>Still to bill <Money value={x.toBill} /></>} /><Stat label="Earned" value={<Money value={x.recognised} />} hint={<>Still to earn <Money value={x.remaining} /></>} /><Stat label="Billed, not earned" value={<Money value={x.liability} />} hint="Contract liability" /><Stat label="Earned, not billed" value={<Money value={x.asset} />} hint="Contract asset" /></Stats>
    <Card title="What was promised"><Tbl head={["Promise", "Earned", "#Price on its own", "#Share of price", "#Done now", "#Earned to date", "#Recognised", "#Remaining", ""]} empty="" rows={x.obligations.map((o) => [o.description, METHODS[o.method as keyof typeof METHODS], <Money key="s" value={o.standalonePrice} />, <Money key="a" value={o.allocated} />, o.done ? `${o.done}%` : "set the project's cost", o.earned ? <Money key="e" value={o.earned} /> : "—", <Money key="r" value={o.recognised} />, <Money key="m" value={o.remaining} />, edit && c.status === "active" && (o.method === "milestone" || o.method === "usage") ? <ActionButton key="p" action={progressAction.bind(null, o.id)} prompt="Percent complete, from 0 to 100:" promptDefault={String(Number(o.progress))}>Set progress</ActionButton> : ""])} /></Card>
    {edit && c.status === "active" && <FormCard id={`r${key}`} title="Recognise revenue" action={recogniseAction.bind(null, id)} submit="Recognise and post" note={<>Ready to recognise today: Rs <Money value={x.ready} />.</>}><Inp name="date" label="Earned up to" type="date" value={now} required /></FormCard>}
    {can(ctx, "ar.post") && c.status !== "cancelled" && Number(x.toBill) > 0 && <FormCard id={`b${key}`} title="Bill the customer" action={billContractAction.bind(null, id)} submit="Make draft invoice" redirectTo="/ar/invoices/{id}"><Inp name="date" label="Invoice date" type="date" value={now} required /><Inp name="amount" label="Amount before tax" type="amount" required /><Inp name="description" label="Description" value={c.name} className="md:col-span-2" /></FormCard>}
    {edit && c.status !== "cancelled" && <FormCard id={`m${key}`} title="Change or renew" action={modifyContractAction.bind(null, id)} submit="Save change" note="The new price is shared over the same promises. What was already earned is adjusted the next time revenue is recognised."><Inp name="price" label="New total price" type="amount" value={Number(c.price)} required /><Inp name="endDate" label="New end" type="date" value={c.endDate} required /><Inp name="date" label="Date of change" type="date" value={now} required /><Inp name="reason" label="What changed" required /></FormCard>}
    <Card className="mt-4" title="Invoices"><Tbl head={["Number", "Date", "Status", "#Before tax"]} empty="Not billed yet." rows={x.invoices.map((i) => [<Link key="l" className="link code" href={`/ar/invoices/${i.id}`}>{i.number}</Link>, fmtDate(i.invoiceDate), <Status key="s" value={i.status} />, <Money key="m" value={i.subtotal} />])} /></Card>
    <Card className="mt-4" title="What has happened"><Tbl head={["Date", "What", "#Amount", ""]} empty="Nothing yet." rows={x.entries.map((e) => [fmtDate(e.entryDate), KIND[e.kind], <Money key="a" value={e.amount} blankZero />, e.journalId ? <Link key="j" className="link" href={`/gl/journals/${e.journalId}`}>Entry</Link> : ""])} /></Card>
    <Files ctx={ctx} entity="revenue_contract" id={id} /><RecordHistory ctx={ctx} entity="revenue_contract" id={id} />
  </>);
}
