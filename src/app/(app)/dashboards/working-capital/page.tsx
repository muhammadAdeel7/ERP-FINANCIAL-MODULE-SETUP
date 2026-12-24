import { getCtx } from "@/lib/session";
import { executiveKpis, workingCapital } from "@/domain/analytics";
import { BarList, ColumnChart, SERIES } from "@/components/charts";
import { Badge } from "@/components/ui";
import { Kpi, Panel } from "../kpi";

const BUCKET: Record<string, string> = { current: "Not yet due", "1-30": "1–30 days", "31-60": "31–60 days", "61-90": "61–90 days", "90+": "Over 90 days" };

export default async function WorkingCapital() {
  const ctx = await getCtx();
  const k = await executiveKpis(ctx);
  const wc = await workingCapital(ctx, k.asOf);
  const overdue = (t: Record<string, string>) => (["1-30", "31-60", "61-90", "90+"] as const).reduce((a, b) => a + Number(t[b]), 0).toFixed(2);
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-6">
        <Kpi label="Receivables" value={wc.ar.total} href="/reports/aging?side=ar" /><Kpi label="Overdue receivables" value={overdue(wc.ar.totals)} tone={Number(overdue(wc.ar.totals)) > 0 ? "bad" : undefined} />
        <Kpi label="Days sales outstanding" value={k.dso} money={false} hint="Annualised on this year's invoices" />
        <Kpi label="Payables" value={wc.ap.total} href="/reports/aging?side=ap" /><Kpi label="Overdue payables" value={overdue(wc.ap.totals)} />
        <Kpi label="Days payables outstanding" value={k.dpo} money={false} hint="Annualised on this year's bills" />
      </div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Panel title="Aging: receivables and payables" subtitle={`Open documents by days past due, at ${k.period.name}`}>
          <ColumnChart labels={wc.ar.buckets.map((b) => BUCKET[b])} series={[{ name: "Receivables", values: wc.ar.buckets.map((b) => Number(wc.ar.totals[b])) }, { name: "Payables", values: wc.ap.buckets.map((b) => Number(wc.ap.totals[b])), color: SERIES[1] }]} />
        </Panel>
        <Panel title="FBR e-invoice status" subtitle="Posted invoices and notes">
          <div className="flex flex-wrap gap-2 pt-1">{wc.einvoice.length === 0 ? <span className="text-[13px] text-muted">No posted invoices yet.</span> :
            wc.einvoice.map((e) => <span key={e.status} className="flex items-center gap-2 rounded-lg border border-line px-3 py-2 text-[13px]"><Badge tone={e.status === "accepted" ? "good" : e.status === "rejected" ? "bad" : "warn"}>{e.status.replace("_", " ")}</Badge><b className="tabular-nums">{e.n}</b></span>)}</div>
        </Panel>
        <Panel title="Largest customer balances"><BarList items={wc.topCustomers.map((c) => ({ label: c.party, value: Number(c.total) }))} empty="No open receivables." /></Panel>
        <Panel title="Largest supplier balances"><BarList items={wc.topVendors.map((c) => ({ label: c.party, value: Number(c.total) }))} color={SERIES[1]} empty="No open payables." /></Panel>
      </div>
    </div>
  );
}
