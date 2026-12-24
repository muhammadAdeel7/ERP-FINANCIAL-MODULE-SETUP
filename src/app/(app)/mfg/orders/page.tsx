import Link from "next/link";
import { getCtx } from "@/lib/session";
import { formLookups, today } from "@/lib/lookups";
import { can } from "@/domain/core/permissions";
import { listBoms, listWorkOrders } from "@/domain/inv/manufacturing";
import { createWorkOrderAction } from "@/app/module-actions";
import { FormCard, Inp, Sel, Tbl, opts } from "@/components/kit";
import { Card, Money, PageHeader, Status, fmtDate } from "@/components/ui";

export default async function Orders() {
  const ctx = await getCtx(), [rows, boms, lk] = await Promise.all([listWorkOrders(ctx), listBoms(ctx), formLookups(ctx)]);
  return (<>
    <PageHeader title="Work orders" subtitle="Production jobs: materials and labour go into work in process, finished goods come out at actual cost." actions={<Link className="btn" href="/mfg/boms">Bills of materials</Link>} />
    <Card><Tbl head={["Number", "Product", "Location", "Date", "Due", "#To make", "#Made", "#Scrapped", "#In process (Rs)", "Status"]} empty="No work orders yet." rows={rows.map((r) => [<Link key="l" className="link code" href={`/mfg/orders/${r.w.id}`}>{r.w.number}</Link>, r.item, r.location, fmtDate(r.w.orderDate), fmtDate(r.w.dueDate), Number(r.w.plannedQty), Number(r.w.producedQty), Number(r.w.scrappedQty) || "", <Money key="m" value={r.wip} blankZero />, <Status key="s" value={r.w.status} />])} /></Card>
    {can(ctx, "mfg.manage") && <FormCard title="New work order" action={createWorkOrderAction} submit="Create" redirectTo="/mfg/orders/{id}"><Sel name="bomId" label="Product" required options={boms.map((b) => ({ value: b.b.id, label: `${b.code} · ${b.item}` }))} /><Inp name="quantity" label="Quantity to make" type="amount" required /><Sel name="locationId" label="Location" required options={opts(lk.locations)} value={lk.locations[0]?.id} /><Inp name="orderDate" label="Date" type="date" value={today()} required /><Inp name="dueDate" label="Due" type="date" /></FormCard>}
  </>);
}
