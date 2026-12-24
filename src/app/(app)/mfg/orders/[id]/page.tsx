import Link from "next/link";
import { notFound } from "next/navigation";
import { getCtx } from "@/lib/session";
import { today } from "@/lib/lookups";
import { can } from "@/domain/core/permissions";
import { getWorkOrder } from "@/domain/inv/manufacturing";
import { completeOrderAction, issueAction, labourAction, outputAction } from "@/app/module-actions";
import { ActionButton } from "@/components/client";
import { RecordHistory } from "@/components/history";
import { FormCard, Inp, Stats, Tbl } from "@/components/kit";
import { Card, Money, PageHeader, Stat, Status, fmtDate } from "@/components/ui";

const KIND: Record<string, string> = { material: "Material used", labour: "Labour and overhead", output: "Finished goods", variance: "Left over, to variances" };
export default async function WorkOrder({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await getCtx(), id = Number((await params).id) || 0, x = await getWorkOrder(ctx, id); if (!x) notFound(); const { w } = x, now = today(), edit = w.status === "open" && can(ctx, "mfg.manage"), key = String(x.entries.length);
  return (<>
    <PageHeader title={`Work order ${w.number}`} subtitle={<>{Number(w.plannedQty)} {x.item} at {x.location} · <Status value={w.status} /></>} actions={<><Link className="btn" href="/mfg/orders">All work orders</Link>{edit && <ActionButton action={completeOrderAction.bind(null, id, now)} confirm={x.entries.length ? `Complete this order? Rs ${x.wip} still in process goes to variances.` : "Nothing has been recorded, so the order will be cancelled. Continue?"}>{x.entries.length ? "Complete" : "Cancel order"}</ActionButton>}</>} />
    <Stats><Stat label="Made" value={`${Number(w.producedQty)} of ${Number(w.plannedQty)}`} hint={Number(w.scrappedQty) ? `${Number(w.scrappedQty)} scrapped` : undefined} /><Stat label="In process" value={<Money value={x.wip} />} /><Stat label="Actual cost" value={<Money value={x.actual} />} /><Stat label="Standard for what was made" value={<Money value={x.standard} />} hint={<><Money value={x.std.unit} /> each</>} /></Stats>
    {edit && <><FormCard id={`m${key}`} className="mb-4" title="Materials used" action={issueAction.bind(null, id)} submit="Take from stock and post"><Inp name="date" label="Date" type="date" value={now} required />{x.materials.map((m) => <Inp key={m.itemId} name={`q_${m.itemId}`} label={`${m.name}: plan ${m.plan}, used ${m.used}`} type="amount" />)}</FormCard>
      <FormCard id={`l${key}`} className="mb-4" title="Labour" action={labourAction.bind(null, id)} submit="Save and post" note="Overhead is added at the rate on the bill of materials."><Inp name="date" label="Date" type="date" value={now} required /><Inp name="hours" label="Hours" type="amount" required /><Inp name="rate" label="Pay for an hour" type="amount" value={Number(x.b.labourRate)} /></FormCard>
      {Number(x.left) > 0 && <FormCard id={`o${key}`} className="mb-4" title="Finished goods" action={outputAction.bind(null, id)} submit="Receive into stock and post" note={`${x.left} still to make. The cost in process moves into stock in proportion to what is made; scrapped units are carried by the good ones.`}><Inp name="date" label="Date" type="date" value={now} required /><Inp name="good" label="Good units" type="amount" required /><Inp name="scrapped" label="Scrapped units" type="amount" /></FormCard>}</>}
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Card title="Difference from standard"><Tbl head={["", "#Rs"]} empty="" rows={x.variances.map((v) => [v.label, <Money key="v" value={v.amount} />])} foot={["Total (positive means it cost more)", <Money key="t" value={x.variance} />]} /></Card>
      <Card title="Materials"><Tbl head={["Material", "#Plan", "#Used", "#Cost", "#Price", "#Usage"]} empty="" rows={x.materials.map((m) => [m.name, m.plan, m.used, <Money key="a" value={m.actual} />, <Money key="p" value={m.price} />, <Money key="u" value={m.usage} />])} /></Card></div>
    <Card className="mt-4" title="Entries"><Tbl head={["Date", "What", "Item", "#Quantity", "#In process", ""]} empty="Nothing recorded yet." rows={x.entries.map((e) => [fmtDate(e.entryDate), KIND[e.kind], e.item ?? "", Number(e.quantity) || "", <Money key="a" value={e.amount} />, e.journalId ? <Link key="j" className="link" href={`/gl/journals/${e.journalId}`}>Entry</Link> : ""])} /></Card>
    <RecordHistory ctx={ctx} entity="work_order" id={id} />
  </>);
}
