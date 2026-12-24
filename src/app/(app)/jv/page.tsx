import Link from "next/link";
import { getCtx } from "@/lib/session";
import { formLookups, today } from "@/lib/lookups";
import { can } from "@/domain/core/permissions";
import { listVentures } from "@/domain/joint-ventures";
import { saveVentureAction } from "@/app/module-actions";
import { LinesForm } from "@/components/fields";
import { Grid, Inp, Sel, Tbl, opts } from "@/components/kit";
import { Card, Money, PageHeader, Status } from "@/components/ui";

export default async function Ventures() {
  const ctx = await getCtx(), [rows, lk] = await Promise.all([listVentures(ctx), formLookups(ctx)]), partners = [...new Map([...lk.customers, ...lk.vendors].map((p) => [p.id, p])).values()].sort((a, b) => a.name.localeCompare(b.name));
  return (<>
    <PageHeader title="Joint ventures" subtitle="Ventures you run for yourself and partners. Costs are booked to the venture's project; partners are then billed their share." />
    <Card><Tbl head={["Code", "Venture", "Project", "Our share", "Partners", "#Partners owe us", "Status"]} empty="No joint ventures yet." rows={rows.map((r) => [<Link key="l" className="link code" href={`/jv/${r.v.id}`}>{r.v.code}</Link>, r.v.name, r.project, `${r.ourShare}%`, r.partners.map((p) => `${p.name} ${Number(p.share)}%`).join(", "), <Money key="m" value={r.owed} />, <Status key="s" value={r.v.status} />])} /></Card>
    {can(ctx, "jv.manage") && <Card className="mt-4" title="New joint venture"><LinesForm key={rows.length} total={false} columns={[{ key: "partyId", label: "Partner", type: "select", options: opts(partners).map((o) => ({ value: String(o.value), label: o.label })), width: "300px" }, { key: "share", label: "Share %", type: "amount" }]} blank={{ partyId: "", share: "" }} action={saveVentureAction.bind(null, null)} submitLabel="Save venture" redirectTo="/jv/{id}"><div className="p-4"><Grid><Inp name="code" label="Code" required /><Inp name="name" label="Name" required /><Sel name="projectId" label="Project that collects its costs" required options={opts(lk.projects)} /><Inp name="agreementRef" label="Agreement reference" /><Inp name="startDate" label="Start" type="date" value={today()} required /><Inp name="endDate" label="Planned end" type="date" /></Grid><p className="mt-2 text-[12px] text-muted">List only the partners. Whatever is left of 100% is ours.</p></div></LinesForm></Card>}
  </>);
}
