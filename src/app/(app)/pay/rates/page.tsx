import { getCtx } from "@/lib/session";
import { today } from "@/lib/lookups";
import { can } from "@/domain/core/permissions";
import { listRates } from "@/domain/pay/people";
import { D } from "@/domain/money";
import { saveRatesAction } from "@/app/payroll-actions";
import { SubmitForm } from "@/components/client";
import { Card, Field, Money, Notice, PageHeader, fmtDate } from "@/components/ui";

const n = (v?: string | null) => (v == null ? "" : D(v).toString());
export default async function Rates() {
  const ctx = await getCtx(), rows = await listRates(ctx), now = today(), r = rows.find((x) => x.effectiveFrom <= now) ?? rows[0];
  return (<>
    <PageHeader title="Tax and contribution rates" subtitle="Used by every payroll from the month they start. Payroll already posted keeps the rates it used." />
    {r && (!r.eobiWage || !r.sessiLimit) && <div className="mb-4"><Notice>Enter the current notified wage for EOBI and the SESSI wage limit before paying anyone covered by them. Check the figures with EOBI and SESSI: published guides do not agree.</Notice></div>}
    {rows.map((x) => <Card key={x.id} title={`From ${fmtDate(x.effectiveFrom)}`} className="mb-4"><div className="grid grid-cols-1 md:grid-cols-2"><table className="table"><thead><tr><th className="num">Yearly pay over</th><th className="num">Tax on the pay below that</th><th className="num">Rate above it</th></tr></thead><tbody>{x.slabs.map((s) => <tr key={s.over}><td className="num"><Money value={s.over} /></td><td className="num"><Money value={s.fixed} /></td><td className="num">{D(s.rate).toString()}%</td></tr>)}</tbody></table>
      <dl className="grid grid-cols-[190px_1fr] content-start gap-y-1.5 px-4 py-3 text-[13px]"><dt className="text-muted">Wage for EOBI</dt><dd>{x.eobiWage ? <Money value={x.eobiWage} /> : "Not entered"}</dd><dt className="text-muted">EOBI, company and employee</dt><dd>{n(x.eobiEmployer)}% and {n(x.eobiEmployee)}%</dd><dt className="text-muted">SESSI, company</dt><dd>{n(x.sessiRate)}%, on pay up to {x.sessiLimit ? <Money value={x.sessiLimit} /> : "a limit not entered yet"}</dd>{x.note && <><dt className="text-muted">Note</dt><dd>{x.note}</dd></>}</dl></div></Card>)}
    {can(ctx, "payroll.manage") && <Card title="Enter or correct rates"><SubmitForm action={saveRatesAction} submitLabel="Save rates" className="p-4"><p className="mb-3 text-[13px] text-muted">Saving for a month already in the list replaces it. New salary tax slabs are needed every July.</p>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3"><Field label="From the start of"><input type="month" name="from" required className="input" defaultValue={r?.effectiveFrom.slice(0, 7)} /></Field><Field label="Wage for EOBI"><input name="eobiWage" inputMode="decimal" className="input num" defaultValue={n(r?.eobiWage)} /></Field><Field label="EOBI from company, %"><input name="eobiEmployer" inputMode="decimal" className="input num" defaultValue={n(r?.eobiEmployer ?? "5")} /></Field>
        <Field label="EOBI from employee, %"><input name="eobiEmployee" inputMode="decimal" className="input num" defaultValue={n(r?.eobiEmployee ?? "1")} /></Field><Field label="SESSI from company, %"><input name="sessiRate" inputMode="decimal" className="input num" defaultValue={n(r?.sessiRate ?? "6")} /></Field><Field label="SESSI wage limit"><input name="sessiLimit" inputMode="decimal" className="input num" defaultValue={n(r?.sessiLimit)} /></Field></div>
      <h3 className="mb-2 mt-5 text-[14px] font-semibold">Salary tax slabs</h3><div className="grid max-w-md grid-cols-2 gap-2 text-[12.5px] text-muted"><span>Yearly pay over</span><span>Rate above it, %</span>{Array.from({ length: 10 }, (_, i) => [<input key={`o${i}`} aria-label={`Slab ${i + 1}, over`} name={`over_${i}`} inputMode="decimal" className="input num" defaultValue={n(r?.slabs[i]?.over)} />, <input key={`r${i}`} aria-label={`Slab ${i + 1}, rate`} name={`rate_${i}`} inputMode="decimal" className="input num" defaultValue={n(r?.slabs[i]?.rate)} />])}</div>
      <Field label="Note" className="mt-3"><input name="note" className="input" placeholder="Where the figures came from" defaultValue={r?.note ?? ""} /></Field></SubmitForm></Card>}
  </>);
}
