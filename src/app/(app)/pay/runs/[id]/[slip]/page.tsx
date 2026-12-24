import Link from "next/link";
import { notFound } from "next/navigation";
import { getCtx } from "@/lib/session";
import { can } from "@/domain/core/permissions";
import { listComponents } from "@/domain/pay/people";
import { getSlip, monthName } from "@/domain/pay/runs";
import { D } from "@/domain/money";
import { saveSlipAction } from "@/app/payroll-actions";
import { LinesForm } from "@/components/fields";
import { Card, Field, Money, Notice, PageHeader } from "@/components/ui";

export default async function Slip({ params }: { params: Promise<{ id: string; slip: string }> }) {
  const p = await params, id = Number(p.id) || 0, ctx = await getCtx(), g = await getSlip(ctx, id, Number(p.slip) || 0); if (!g) notFound();
  const { s, e } = g.slip, c = s.calc, edit = g.run.status === "draft" && can(ctx, "payroll.manage"), items = edit ? (await listComponents(ctx)).filter((x) => x.c.isActive || s.inputs.items.some((i) => i.componentId === x.c.id)) : [];
  const List = ({ title, kind, total }: { title: string; kind: string; total: string }) => <Card title={title}><table className="table"><tbody>{g.lines.filter((l) => l.kind === kind).map((l) => <tr key={l.id}><td>{l.label}</td><td className="num"><Money value={l.amount} /></td></tr>)}<tr className="font-semibold"><td>Total</td><td className="num"><Money value={total} /></td></tr></tbody></table></Card>;
  return (<>
    <PageHeader title={`${e.name}, ${monthName(g.run.month)}`} subtitle={<><Link className="link" href={`/pay/employees/${e.id}`}>{e.code}</Link> · {D(s.employedDays).minus(s.unpaidDays).toString()} of {s.monthDays} days paid · net pay Rs <Money value={s.net} /></>} actions={g.run.status === "posted" && <Link className="btn" target="_blank" href={`/print/payslip/${s.id}`}>Print payslip</Link>} />
    {D(s.net).lt(0) && <div className="mb-4"><Notice>The deductions are more than the pay. Take less this month before sending the payroll for approval.</Notice></div>}
    <div className="mb-4 grid grid-cols-1 items-start gap-4 md:grid-cols-3"><List title="Pay" kind="earning" total={s.gross} /><List title="Deductions" kind="deduction" total={s.deductions} /><List title="Paid by the company on top" kind="employer" total={s.employerCost} /></div>
    <Card title="How the income tax was worked out" className="mb-4"><table className="table"><tbody>{([["Taxable pay earlier in the tax year", c.earned], ["Taxable pay this month", s.taxable], ["Taxable pay expected in the months ahead", c.ahead], ["Taxable pay for the year", c.annual], [`Tax for the year (tax year ${c.taxYear})`, c.annualTax], ["Tax already taken", c.taxSoFar]] as const).map(([l, v]) => <tr key={l}><td>{l}</td><td className="num"><Money value={v} /></td></tr>)}
      <tr className="font-semibold"><td>What is left, spread over {c.monthsLeft} month{c.monthsLeft === 1 ? "" : "s"}, to the nearest rupee</td><td className="num"><Money value={c.tax} /></td></tr>{s.taxManual && <tr><td>Entered by hand instead: {s.taxReason}</td><td className="num"><Money value={s.taxManual} /></td></tr>}</tbody></table></Card>
    {edit && <Card title="Changes for this month only"><LinesForm submitLabel="Save and recalculate" redirectTo={`/pay/runs/${id}`} blank={{ componentId: "", amount: "" }} total={false} action={saveSlipAction.bind(null, s.id)} initial={s.inputs.items.length ? s.inputs.items.map((i) => ({ componentId: String(i.componentId), amount: D(i.amount).toString() })) : undefined}
      columns={[{ key: "componentId", label: "One-off pay or deduction", type: "select", width: "260px", options: items.map((x) => ({ value: String(x.c.id), label: `${x.c.name} (${x.c.kind === "earning" ? "paid" : "deducted"})` })) }, { key: "amount", label: "Amount", type: "amount", width: "140px" }]}>
      <div className="grid grid-cols-1 gap-3 p-4 md:grid-cols-3"><Field label="Unpaid days"><input name="unpaidDays" inputMode="decimal" className="input num" defaultValue={D(s.unpaidDays).toString()} /></Field>
        <Field label="Income tax by hand (blank = worked out)"><input name="taxManual" inputMode="decimal" className="input num" defaultValue={s.taxManual ?? ""} /></Field><Field label="Reason, if entered by hand"><input name="taxReason" className="input" defaultValue={s.taxReason ?? ""} /></Field>
        {g.advances.map((a) => <Field key={a.id} label={`Recover from ${a.number}, Rs ${D(a.amount).minus(a.settled).toFixed(2)} left`}><input name={`a_${a.id}`} inputMode="decimal" className="input num" defaultValue={s.inputs.advances.find((x) => x.advanceId === a.id)?.amount ?? ""} /></Field>)}</div></LinesForm></Card>}
  </>);
}
