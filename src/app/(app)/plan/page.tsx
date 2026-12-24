import Link from "next/link";
import { getCtx } from "@/lib/session";
import { today } from "@/lib/lookups";
import { can } from "@/domain/core/permissions";
import { compareScenarios } from "@/domain/planning";
import { Tbl } from "@/components/kit";
import { Badge, Card, Money, PageHeader } from "@/components/ui";
import { ScenarioForm } from "./form";

export default async function Plans() {
  const ctx = await getCtx(), rows = await compareScenarios(ctx);
  return (<>
    <PageHeader title="Scenarios and forecasts" subtitle="What profit, cash and the balance sheet would look like in the best, expected and worst case. Nothing here is posted." />
    <Card><Tbl head={["Scenario", "Case", "Months", "#Sales", "#Profit", "#Cash at the end", "#Lowest cash", "In"]} empty="No scenarios yet. Add an expected case first, then a best and a worst." rows={rows.map((f) => [<Link key="l" className="link" href={`/plan/${f.s.id}`}>{f.s.name}</Link>, <Badge key="k" tone={f.s.kind === "best" ? "good" : f.s.kind === "worst" ? "bad" : "neutral"}>{f.s.kind}</Badge>, `${f.s.months} from ${f.s.startDate.slice(0, 7)}`, <Money key="r" value={f.totals.revenue} />, <Money key="p" value={f.totals.profit} />, <Money key="c" value={f.totals.cash} />, <span key="w" className={Number(f.lowest.cash) < 0 ? "text-bad" : ""}><Money value={f.lowest.cash} /></span>, f.lowest.month])} /></Card>
    {can(ctx, "plan.manage") && <ScenarioForm key={rows.length} start={`${today().slice(0, 7)}-01`} />}
  </>);
}
