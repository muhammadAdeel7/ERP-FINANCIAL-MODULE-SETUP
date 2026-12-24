import Link from "next/link";
import { getCtx } from "@/lib/session";
import { formLookups } from "@/lib/lookups";
import { can } from "@/domain/core/permissions";
import { centreReport } from "@/domain/cost";
import { saveCentreAction } from "@/app/module-actions";
import { DateRange, reportDates } from "@/components/date-range";
import { FormCard, Sel, Tbl, opts } from "@/components/kit";
import { Badge, Card, Money, PageHeader } from "@/components/ui";

export default async function Centres({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; edit?: string }> }) {
  const ctx = await getCtx(), sp = await searchParams, d = await reportDates(ctx, sp), [r, lk] = await Promise.all([centreReport(ctx, d.from, d.to), formLookups(ctx)]), e = r.rows.find((x) => String(x.d.id) === sp.edit);
  return (<>
    <PageHeader title="Cost and profit centres" subtitle="Every department with the ones below it added in. Allocated costs are included." /><DateRange {...d} />
    <Card><Tbl head={["Department", "Kind", "#Income", "#Own costs", "#Costs with those below", "#Result", ""]} empty="No departments yet." rows={r.rows.map((x) => [<span key="n" style={{ paddingLeft: x.depth * 20 }}>{x.d.code} · {x.d.name}</span>, <Badge key="k" tone={x.d.kind === "profit" ? "good" : "neutral"}>{x.d.kind} centre</Badge>, <Money key="i" value={x.income} blankZero />, <Money key="o" value={x.ownCost} blankZero />, <Money key="c" value={x.cost} blankZero />, <Money key="r" value={x.result} />, can(ctx, "cost.manage") ? <Link key="e" className="link" href={`?from=${d.from}&to=${d.to}&edit=${x.d.id}`}>Change</Link> : ""])} foot={["Whole company, including lines with no department", "", <Money key="i" value={r.company.income} />, "", <Money key="c" value={r.company.cost} />, <Money key="r" value={r.company.result} />, ""]} /></Card>
    {e && can(ctx, "cost.manage") && <FormCard id={`c${e.d.id}`} title={`${e.d.code} ${e.d.name}`} action={saveCentreAction.bind(null, e.d.id)} redirectTo="/cost/centres"><Sel name="kind" label="Kind" blank={null} value={e.d.kind} options={[{ value: "cost", label: "Cost centre" }, { value: "profit", label: "Profit centre" }]} /><Sel name="parentId" label="Belongs under" options={opts(lk.departments.filter((x) => x.id !== e.d.id))} value={e.d.parentId} blank="Top level" /></FormCard>}
  </>);
}
