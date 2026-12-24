import { getCtx } from "@/lib/session";
import { D, sum } from "@/domain/money";
import { movements } from "@/domain/fa/events";
import { DateRange, reportDates } from "@/components/date-range";
import { Tbl } from "@/components/kit";
import { Card, Money, PageHeader } from "@/components/ui";

export default async function Movements({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const ctx = await getCtx(), d = await reportDates(ctx, await searchParams), rows = await movements(ctx, d.from, d.to), n = (v: string) => <Money value={v} blankZero />, t = (k: keyof (typeof rows)[number]) => <Money value={sum(rows.map((r) => r[k])).toFixed(2)} />, cost = ["opening", "additions", "changes", "disposals", "closing"] as const, depr = ["deprOpening", "charge", "deprChanges", "deprDisposals", "deprClosing"] as const;
  return (<>
    <PageHeader title="Fixed asset movements" subtitle="The table for the notes to the accounts (IAS 16): cost and depreciation from the start of the period to the end, by category." /><DateRange {...d} />
    <Card title="Cost"><Tbl head={["Category", "#Opening", "#Added", "#Revalued or split", "#Disposed", "#Closing"]} empty="No assets in these dates." rows={rows.map((r) => [r.name, ...cost.map((k) => <span key={k}>{n(r[k])}</span>)])} foot={["Total", ...cost.map(t)]} /></Card>
    <Card className="mt-4" title="Depreciation"><Tbl head={["Category", "#Opening", "#Charged", "#Impaired or split", "#Disposed", "#Closing", "#Book value"]} empty="No assets in these dates." rows={rows.map((r) => [r.name, ...depr.map((k) => <span key={k}>{n(r[k])}</span>), <Money key="b" value={D(r.closing).minus(r.deprClosing).toFixed(2)} />])} foot={["Total", ...depr.map(t), <Money key="b" value={sum(rows.map((r) => D(r.closing).minus(r.deprClosing))).toFixed(2)} />]} /></Card>
  </>);
}
