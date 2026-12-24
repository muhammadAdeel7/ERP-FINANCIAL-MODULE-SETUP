import Link from "next/link";
import { notFound } from "next/navigation";
import { getCtx } from "@/lib/session";
import { can } from "@/domain/core/permissions";
import { getScenario } from "@/domain/planning";
import { removeScenarioAction } from "@/app/module-actions";
import { ActionButton } from "@/components/client";
import { Stats, Tbl } from "@/components/kit";
import { Card, Money, Notice, PageHeader, Stat, fmtDate } from "@/components/ui";
import { ScenarioForm } from "../form";

const ROWS = [["revenue", "Sales"], ["cost", "Cost of sales"], ["opex", "Expenses"], ["depreciation", "Depreciation"], ["other", "Other income less other costs"], ["tax", "Income tax"], ["profit", "Profit"], ["received", "Received from customers"], ["paid", "Paid to suppliers and staff"], ["capex", "Spent on assets"], ["net", "Change in cash"], ["cash", "Cash at month end"]] as const, BOLD = ["profit", "net", "cash"];
export default async function Plan({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await getCtx(), f = await getScenario(ctx, Number((await params).id) || 0); if (!f) notFound(); const { s, used } = f, edit = can(ctx, "plan.manage");
  return (<>
    <PageHeader title={s.name} subtitle={`${s.kind} case, ${s.months} months from ${s.startDate.slice(0, 7)}${s.note ? `. ${s.note}` : ""}`} actions={<><Link className="btn" href="/plan">All scenarios</Link>{edit && <ActionButton variant="danger" action={removeScenarioAction.bind(null, s.id)} confirm={`Delete the scenario "${s.name}"?`} redirectTo="/plan">Delete</ActionButton>}</>} />
    {f.basedOn.months === 0 && <div className="mb-4"><Notice>There were no sales in the twelve months before this plan starts, so it has nothing to build on.</Notice></div>}{Number(f.lowest.cash) < 0 && <div className="mb-4"><Notice tone="bad">Cash runs out: it falls to Rs <Money value={f.lowest.cash} /> in {f.lowest.month}.</Notice></div>}
    <Stats><Stat label="Sales" value={<Money value={f.totals.revenue} />} /><Stat label="Profit" value={<Money value={f.totals.profit} />} /><Stat label="Change in cash" value={<Money value={f.totals.net} />} /><Stat label="Cash at the end" value={<Money value={f.totals.cash} />} /></Stats>
    <Card title="Month by month"><Tbl head={["", ...f.rows.map((r) => `#${r.month}`)]} empty="" rows={ROWS.map(([k, label]) => [BOLD.includes(k) ? <b key="l">{label}</b> : label, ...f.rows.map((r) => <span key={r.month} className={`${BOLD.includes(k) ? "font-semibold" : ""} ${Number(r[k]) < 0 ? "text-bad" : ""}`}><Money value={r[k]} blankZero /></span>)])} /></Card>
    <Card className="mt-4" title="Balance sheet"><Tbl head={["", "#At the start", "#At the end"]} empty="" rows={f.sheet.map((r) => [r.label, <Money key="o" value={r.opening} />, <Money key="c" value={r.closing} />])} /></Card>
    <p className="mt-3 text-[12.5px] text-muted">Based on {f.basedOn.months} month(s) of figures between {fmtDate(f.basedOn.from)} and {fmtDate(f.basedOn.to)}. Used: cost of sales {used.costRatio}% of sales, customers pay in {used.collectionDays} days, we pay in {used.paymentDays} days, tax {used.taxRate}% of profit. Loans and other balances are assumed not to change.</p>
    {edit && <ScenarioForm s={s} start={s.startDate} />}
  </>);
}
