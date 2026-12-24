import Link from "next/link";
import { getCtx } from "@/lib/session";
import { profitBy } from "@/domain/cost";
import { sum } from "@/domain/money";
import { DateRange, reportDates } from "@/components/date-range";
import { Sel, Tbl } from "@/components/kit";
import { Card, Money, PageHeader } from "@/components/ui";

export default async function Profitability({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; by?: string }> }) {
  const ctx = await getCtx(), sp = await searchParams, d = await reportDates(ctx, sp), by = sp.by === "project" ? "project" : "customer", rows = await profitBy(ctx, by, d.from, d.to), t = (k: "sales" | "costOfSales" | "other" | "profit") => <Money value={sum(rows.map((r) => r[k])).toFixed(2)} />;
  return (<>
    <PageHeader title="Profitability" subtitle="Which customers and projects make money. For items and departments, see Inventory reports and Results by segment." /><DateRange {...d}><Sel name="by" label="By" blank={null} value={by} options={[{ value: "customer", label: "Customer" }, { value: "project", label: "Project" }]} /></DateRange>
    <Card><Tbl head={[by === "customer" ? "Customer" : "Project", "#Sales", "#Cost of sales", "#Other costs", "#Profit", "#Margin"]} empty="Nothing in these dates." rows={rows.map((r) => [<Link key="l" className="link" href={by === "customer" ? `/parties/${r.id}` : `/projects/${r.id}`}>{r.name}</Link>, <Money key="s" value={r.sales} />, <Money key="c" value={r.costOfSales} blankZero />, <Money key="o" value={r.other} blankZero />, <Money key="p" value={r.profit} />, r.margin ? `${r.margin}%` : "—"])} foot={["Total", t("sales"), t("costOfSales"), t("other"), t("profit"), ""]} /></Card>
    {by === "customer" && <p className="mt-3 text-[12.5px] text-muted">Shows costs that carry the customer&apos;s name in the ledger. Costs that belong to no one customer are not shared out here.</p>}
  </>);
}
