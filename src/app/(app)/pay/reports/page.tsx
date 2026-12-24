import Link from "next/link";
import { getCtx } from "@/lib/session";
import { today } from "@/lib/lookups";
import { monthName, yearReport } from "@/domain/pay/runs";
import { taxYearOf } from "@/domain/pay/calc";
import { sum } from "@/domain/money";
import { Card, EmptyRow, Money, PageHeader } from "@/components/ui";

const COLS = [["gross", "Gross pay"], ["taxable", "Taxable pay"], ["tax", "Income tax"], ["eobi", "EOBI"], ["sessi", "SESSI"], ["pf", "Provident fund"], ["net", "Net pay"], ["cost", "Cost to company"]] as const;
export default async function PayReports({ searchParams }: { searchParams: Promise<{ year?: string }> }) {
  const ctx = await getCtx(), now = taxYearOf(today().slice(0, 7)), q = Number((await searchParams).year), year = Number.isInteger(q) && q > 2000 && q < 2101 ? q : now, r = await yearReport(ctx, year);
  return (<>
    <PageHeader title="Payroll reports" subtitle={`Tax year ${year}: July ${year - 1} to June ${year}. Posted payroll only.`} actions={<a className="btn" href={`/export/payroll-year?year=${year}`}>Download (CSV)</a>} />
    <nav className="mb-4 flex gap-4 text-[13px]"><Link className="link" href={`?year=${year - 1}`}>Tax year {year - 1}</Link>{year < now && <Link className="link" href={`?year=${year + 1}`}>Tax year {year + 1}</Link>}</nav>
    <Card title="Pay, tax and contributions by person" className="mb-4"><div className="overflow-x-auto"><table className="table"><thead><tr><th>Employee</th><th className="num">Months</th>{COLS.map(([k, l]) => <th key={k} className="num">{l}</th>)}<th className="num">Gratuity held now</th></tr></thead>
      <tbody>{r.people.length === 0 && <EmptyRow cols={11}>No posted payroll in this tax year.</EmptyRow>}{r.people.map((p) => <tr key={p.e.id}><td><Link className="link" href={`/pay/employees/${p.e.id}`}>{p.e.name}</Link></td><td className="num">{p.months}</td>{COLS.map(([k]) => <td key={k} className="num"><Money value={p[k]} blankZero /></td>)}<td className="num"><Money value={p.gratuity} blankZero /></td></tr>)}
        {r.people.length > 0 && <tr className="font-semibold"><td>Total</td><td />{COLS.map(([k]) => <td key={k} className="num"><Money value={sum(r.people.map((p) => p[k])).toFixed(2)} /></td>)}<td className="num"><Money value={sum(r.people.map((p) => p.gratuity)).toFixed(2)} /></td></tr>}</tbody></table></div></Card>
    {r.months.length > 0 && <Card title="Cost by department, with company contributions"><div className="overflow-x-auto"><table className="table"><thead><tr><th>Department</th>{r.months.map((m) => <th key={m} className="num">{monthName(m)}</th>)}<th className="num">Total</th></tr></thead><tbody>{r.departments.map((d) => <tr key={d.department}><td>{d.department}</td>{d.byMonth.map((v, i) => <td key={i} className="num"><Money value={v} blankZero /></td>)}<td className="num font-semibold"><Money value={sum(d.byMonth).toFixed(2)} /></td></tr>)}</tbody></table></div></Card>}
  </>);
}
