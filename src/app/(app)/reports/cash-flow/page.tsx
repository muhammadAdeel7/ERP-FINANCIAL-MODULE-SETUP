import { Fragment } from "react";
import { getCtx } from "@/lib/session";
import { cashFlow } from "@/domain/statements";
import { D } from "@/domain/money";
import { DateRange, reportDates } from "@/components/date-range";
import { Card, Money, Notice, PageHeader, fmtDate } from "@/components/ui";

export default async function CashFlow({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const ctx = await getCtx(), { from, to } = await reportDates(ctx, await searchParams), c = await cashFlow(ctx, from, to), ok = D(c.difference).isZero();
  const line = (label: string, v: string, strong = false) => <tr className={strong ? "font-semibold" : ""}><td className={strong ? "" : "pl-6"}>{label}</td><td className="num"><Money value={v} /></td></tr>, head = (t: string) => <tr><td colSpan={2} className="pt-4 font-semibold">{t}</td></tr>, rows = (xs: { label: string; amount: string }[]) => xs.map((r) => <Fragment key={r.label}>{line(r.label, r.amount)}</Fragment>);
  return (<>
    <PageHeader title="Cash flow statement" subtitle="Where cash came from and where it went (IAS 7, indirect method)." /><DateRange from={from} to={to} />
    {!ok && <div className="mb-4"><Notice tone="bad">Rs <Money value={c.difference} /> of the change in cash is not explained. Check for accounts added without a category.</Notice></div>}
    <Card title={`${fmtDate(from)} to ${fmtDate(to)}`}><table className="table"><tbody>
      {head("Operating activities")}{rows(c.operating)}{line("Before changes in working capital", c.beforeWorkingCapital, true)}{rows(c.working)}{line("Cash from operations", c.cashFromOperations, true)}{rows(c.paid)}{line("Net cash from operating activities", c.netOperating, true)}
      {head("Investing activities")}{rows(c.investing)}{line("Net cash used in investing activities", c.netInvesting, true)}{head("Financing activities")}{rows(c.financing)}{line("Net cash from financing activities", c.netFinancing, true)}
      {!D(c.fxOnCash).isZero() && line("Effect of exchange rates on cash", c.fxOnCash)}{line("Net change in cash", c.net, true)}{line("Cash at the start", c.opening)}{line("Cash at the end", c.closing, true)}</tbody></table></Card>
    <Card className="mt-4" title="Cash at the end is made up of"><table className="table"><tbody>{c.balances.map((b) => <tr key={b.code}><td><span className="code text-muted">{b.code}</span> {b.name}</td><td className="num"><Money value={b.amount} /></td></tr>)}</tbody></table></Card>
  </>);
}
