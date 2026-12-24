import { getCtx } from "@/lib/session";
import { today } from "@/lib/lookups";
import { cashForecast } from "@/domain/cm/forecast";
import { D } from "@/domain/money";
import { Card, EmptyRow, Money, Notice, PageHeader, Stat, fmtDate } from "@/components/ui";

export default async function Forecast() {
  const f = await cashForecast(await getCtx(), today()), short = D(f.lowest.amount).lt(0);
  return (<>
    <PageHeader title="Cash forecast, next 13 weeks" subtitle="From what is already entered: unpaid invoices, bills, approved orders, loans, leases and deposits. Salaries, taxes and future sales are not included." />
    {short && <div className="mb-4"><Notice tone="bad">Cash would run short in the week of {fmtDate(f.lowest.week)}.</Notice></div>}
    <div className="mb-4 grid grid-cols-1 gap-3 md:grid-cols-3"><Stat label="Cash and bank today" value={<Money value={f.opening} />} /><Stat label="Lowest point" value={<Money value={f.lowest.amount} />} hint={`Week of ${fmtDate(f.lowest.week)}`} /><Stat label="After 13 weeks" value={<Money value={f.cols.at(-1)!.closing} />} /></div>
    <Card><div className="overflow-x-auto"><table className="table"><thead><tr><th className="min-w-[190px]">Week starting</th>{f.cols.map((c) => <th key={c.from} className="num whitespace-nowrap">{fmtDate(c.from)}</th>)}</tr></thead><tbody>
      <tr className="text-muted"><td>Opening</td>{f.cols.map((c) => <td key={c.from} className="num"><Money value={c.opening} /></td>)}</tr>
      {f.rows.map((r) => <tr key={r.label}><td>{r.label}</td>{r.values.map((v, i) => <td key={i} className="num"><Money value={v} blankZero /></td>)}</tr>)}
      <tr className="font-medium"><td>Net movement</td>{f.cols.map((c) => <td key={c.from} className="num"><Money value={c.net} /></td>)}</tr>
      <tr className="font-semibold"><td>Closing</td>{f.cols.map((c) => <td key={c.from} className={`num ${D(c.closing).lt(0) ? "text-bad" : ""}`}><Money value={c.closing} /></td>)}</tr></tbody></table></div></Card>
    <Card className="mt-4" title="Largest items"><table className="table"><tbody>{f.biggest.length === 0 && <EmptyRow cols={4}>Nothing is due in the next 13 weeks.</EmptyRow>}{f.biggest.map((b, i) => <tr key={i}><td>{fmtDate(b.date)}</td><td>{b.label}</td><td>{b.detail}</td><td className="num"><Money value={b.amount} /></td></tr>)}</tbody></table></Card>
    <p className="mt-3 text-[12.5px] text-muted">Customers are expected to pay as late as they usually do. Overdue invoices are placed in the second week unless the customer promised a date; overdue bills in the first week; orders not yet billed 30 days after delivery.</p>
  </>);
}
