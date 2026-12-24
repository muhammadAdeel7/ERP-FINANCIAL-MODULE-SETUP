import { getCtx } from "@/lib/session";
import { formLookups } from "@/lib/lookups";
import { can } from "@/domain/core/permissions";
import { breakEven } from "@/domain/cost";
import { behaviourAction } from "@/app/module-actions";
import { ActionButton } from "@/components/client";
import { DateRange, reportDates } from "@/components/date-range";
import { Sel, Stats, Tbl, opts } from "@/components/kit";
import { Badge, Card, Money, PageHeader, Stat } from "@/components/ui";

export default async function BreakEven({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; dept?: string }> }) {
  const ctx = await getCtx(), sp = await searchParams, d = await reportDates(ctx, sp), dept = Number(sp.dept) || null, [x, lk] = await Promise.all([breakEven(ctx, d.from, d.to, dept), formLookups(ctx)]);
  return (<>
    <PageHeader title="Contribution and break-even" subtitle="How much each rupee of sales contributes after variable costs, and the sales needed to cover fixed costs." /><DateRange {...d}><Sel name="dept" label="Department" options={opts(lk.departments)} value={dept} blank="Whole company" /></DateRange>
    <Stats><Stat label="Sales" value={<Money value={x.sales} />} /><Stat label="Contribution" value={<Money value={x.contribution} />} hint={x.ratio ? `${x.ratio}% of sales` : undefined} /><Stat label="Sales needed to break even" value={x.breakEven ? <Money value={x.breakEven} /> : "—"} hint={x.breakEven ? undefined : "Sales do not cover variable costs"} /><Stat label="Margin of safety" value={x.safety ? `${x.safety}%` : "—"} hint="How far sales can fall before a loss" /></Stats>
    <Card title="Costs and how they behave"><Tbl head={["Code", "Account", "Behaves as", "#Amount", ""]} empty="No costs in these dates." rows={x.costs.map((c) => [c.code, c.name, <Badge key="b" tone={c.behaviour === "variable" ? "info" : "neutral"}>{c.behaviour}</Badge>, <Money key="m" value={c.amount} />, can(ctx, "cost.manage") ? <ActionButton key="s" action={behaviourAction.bind(null, c.id, c.behaviour === "variable" ? "fixed" : "variable")}>Make {c.behaviour === "variable" ? "fixed" : "variable"}</ActionButton> : ""])} foot={["", `Variable, fixed`, "", <span key="t"><Money value={x.variable} /> · <Money value={x.fixed} /></span>, ""]} /></Card>
    <p className="mt-3 text-[12.5px] text-muted">Cost of sales is treated as variable and operating expenses as fixed until you change an account here. Operating profit before other income and tax: Rs <Money value={x.profit} />.</p>
  </>);
}
