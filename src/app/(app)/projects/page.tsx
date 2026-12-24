import { AddMany } from "@/components/add-many";
import Link from "next/link";
import { getCtx } from "@/lib/session";
import { formLookups, today } from "@/lib/lookups";
import { can } from "@/domain/core/permissions";
import { sum } from "@/domain/money";
import { listProjects } from "@/domain/projects";
import { Card, Money, PageHeader, Status, fmtDate } from "@/components/ui";
import { Tbl } from "@/components/kit";
import { ProjectForm } from "./form";

export default async function Projects() {
  const ctx = await getCtx(), now = today(), [rows, lk] = await Promise.all([listProjects(ctx, now), formLookups(ctx)]);
  const total = (k: "revenue" | "cost" | "profit") => <Money value={sum(rows.map((r) => r[k])).toFixed(2)} />;
  return (<>
    <PageHeader title="Projects" subtitle="Costs, sales and profit of each project, straight from the ledger. Choose the project on bills, invoices, claims and journals." actions={<><Link className="btn" href="/projects/time">Timesheets</Link><AddMany kind="projects" /></>} />
    <Card><Tbl head={["Code", "Project", "Customer", "Dates", "Status", "#Contract", "#Revenue", "#Cost", "#Profit", "#Margin"]} empty="No projects yet. Add the first one below."
      rows={rows.map((r) => [<Link key="l" className="link code" href={`/projects/${r.p.id}`}>{r.p.code}</Link>, r.p.name, r.customer ?? "Internal", `${fmtDate(r.p.startDate)}${r.p.endDate ? ` to ${fmtDate(r.p.endDate)}` : ""}`, <Status key="s" value={r.p.status} />, <Money key="c" value={r.p.contractValue} blankZero />, <Money key="r" value={r.revenue} />, <Money key="k" value={r.cost} />, <Money key="p" value={r.profit} />, r.margin ? `${r.margin}%` : "—"])}
      foot={["", "Total", "", "", "", "", total("revenue"), total("cost"), total("profit"), ""]} /></Card>
    {can(ctx, "project.manage") && <ProjectForm lk={lk} today={now} />}
  </>);
}
