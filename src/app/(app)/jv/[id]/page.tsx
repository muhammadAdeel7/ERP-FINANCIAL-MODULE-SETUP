import Link from "next/link";
import { notFound } from "next/navigation";
import { getCtx } from "@/lib/session";
import { formLookups, today } from "@/lib/lookups";
import { can } from "@/domain/core/permissions";
import { DomainError } from "@/domain/core/errors";
import { getVenture } from "@/domain/joint-ventures";
import { billPartnersAction, endVentureAction, settlePartnerAction } from "@/app/module-actions";
import { ActionButton } from "@/components/client";
import { Files } from "@/components/files";
import { RecordHistory } from "@/components/history";
import { FormCard, Inp, Sel, Stats, Tbl, opts } from "@/components/kit";
import { Card, Money, Notice, PageHeader, Stat, Status, fmtDate } from "@/components/ui";

export default async function VenturePage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await getCtx(), id = Number((await params).id) || 0, now = today(), x = await getVenture(ctx, id, now).catch((e) => { if (e instanceof DomainError) notFound(); throw e; }), lk = await formLookups(ctx), edit = can(ctx, "jv.manage") && x.v.status === "active";
  return (<>
    <PageHeader title={`${x.v.code} ${x.v.name}`} subtitle={<><Status value={x.v.status} /> · project <Link className="link" href={`/projects/${x.project.id}`}>{x.project.code}</Link>{x.v.agreementRef && ` · agreement ${x.v.agreementRef}`}</>} actions={<><Link className="btn" href="/jv">All ventures</Link>{edit && <ActionButton action={endVentureAction.bind(null, id)} confirm="End this venture? Everything must be billed and settled first.">End venture</ActionButton>}</>} />
    {!x.agrees && <div className="mb-4"><Notice tone="bad">The partner statements (Rs <Money value={x.owed} />) do not agree with account 1140 (Rs <Money value={x.ledger} />) for this venture.</Notice></div>}
    <Stats><Stat label="Not yet billed to partners" value={<Money value={x.unbilled.total} />} /><Stat label="Partners owe us" value={<Money value={x.owed} />} hint={x.agrees ? "Agrees with the ledger" : undefined} />{x.partners.map((p) => <Stat key={p.partyId} label={`${p.name}, ${Number(p.share)}%`} value={<Money value={p.balance} />} />)}</Stats>
    <Card title={`Costs and income to share, to ${fmtDate(now)}`}><Tbl head={["Code", "Account", "#Whole venture", "#Already shared", "#Partners' share now"]} empty="Nothing has been booked to this venture's project." rows={x.unbilled.lines.map((l) => [l.code, l.name, <Money key="a" value={l.all} />, <Money key="s" value={l.shared} blankZero />, <Money key="d" value={l.due} />])} foot={["", "Total", "", "", <Money key="t" value={x.unbilled.total} />]} /></Card>
    {edit && <><FormCard title="Bill partners" action={billPartnersAction.bind(null, id)} submit="Bill and post" note="Charges each partner its share of everything not shared yet, up to this date. A credit is given if the venture made a profit."><Inp name="date" label="Up to" type="date" value={now} required /></FormCard>
      <FormCard title="Record a settlement" id={String(x.entries.length)} action={settlePartnerAction.bind(null, id)} submit="Save and post"><Sel name="partyId" label="Partner" required options={x.partners.map((p) => ({ value: p.partyId, label: p.name }))} /><Inp name="date" label="Date" type="date" value={now} required /><Inp name="amount" label="Received (minus if paid to them)" type="amount" required /><Sel name="bankAccountId" label="Bank account" required options={opts(lk.banks)} /></FormCard></>}
    {x.partners.map((p) => <Card key={p.partyId} className="mt-4" title={`Statement: ${p.name}`}><Tbl head={["Date", "Number", "What", "#Amount", "#Balance", ""]} empty="Nothing billed yet." rows={p.lines.map((l) => [fmtDate(l.date), l.number, l.kind === "billing" ? "Share of costs" : "Settlement", <Money key="a" value={l.amount} />, <Money key="b" value={l.balance} />, l.journalId ? <Link key="j" className="link" href={`/gl/journals/${l.journalId}`}>Entry</Link> : ""])} /></Card>)}
    <Files ctx={ctx} entity="joint_venture" id={id} /><RecordHistory ctx={ctx} entity="joint_venture" id={id} />
  </>);
}
