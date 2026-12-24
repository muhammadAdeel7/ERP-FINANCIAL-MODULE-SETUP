import Link from "next/link";
import { getCtx } from "@/lib/session";
import { today } from "@/lib/lookups";
import { can } from "@/domain/core/permissions";
import { BANDS, DEFAULT_RATES, eclPreview, listEclRuns, listWriteOffs } from "@/domain/credit";
import { isDate } from "@/domain/core/dates";
import { D } from "@/domain/money";
import { runEclAction } from "@/app/enterprise-actions";
import { ActionButton } from "@/components/client";
import { Card, EmptyRow, Field, Money, Notice, PageHeader, Stat, fmtDate } from "@/components/ui";

const NAME: Record<string, string> = { current: "Not yet due", "1-30": "1 to 30 days late", "31-60": "31 to 60 days late", "61-90": "61 to 90 days late", "90+": "More than 90 days late" };

export default async function Ecl({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams, ctx = await getCtx(), runs = await listEclRuns(ctx), offs = await listWriteOffs(ctx), last = runs[0]?.r.rates as Record<string, string> | undefined, asOf = isDate(sp.asOf) ? sp.asOf! : today();
  const valid = (v?: string) => !!v && /^\d+(\.\d+)?$/.test(v) && Number(v) <= 100, rates = Object.fromEntries(BANDS.map((b, i) => [b, valid(sp[`r${i}`]) ? sp[`r${i}`]! : last?.[b] ?? DEFAULT_RATES[b]])), bad = BANDS.some((_, i) => sp[`r${i}`] != null && !valid(sp[`r${i}`])), p = await eclPreview(ctx, asOf, rates), adj = D(p.adjustment);
  return (<>
    <PageHeader title="Expected credit losses" subtitle="The allowance for money customers may never pay (IFRS 9, simplified approach): a loss rate for each age band." actions={can(ctx, "credit.manage") && !adj.isZero() && !bad && <ActionButton variant="primary" action={runEclAction.bind(null, asOf, rates)} confirm={`Post the change in the allowance at ${asOf}?`}>Post adjustment</ActionButton>} />
    {bad && <div className="mb-4"><Notice>Loss rates must be between 0 and 100%. The last valid rates are shown.</Notice></div>}
    <Card><form><div className="p-4"><Field label="At date" className="max-w-[200px]"><input type="date" name="asOf" className="input" defaultValue={asOf} /></Field></div>
      <table className="table"><thead><tr><th>Age</th><th className="num">Owed</th><th className="num">Loss rate, %</th><th className="num">Expected loss</th></tr></thead><tbody>{p.bands.map((b, i) => <tr key={b.band}><td>{NAME[b.band]}</td><td className="num"><Money value={b.exposure} /></td><td className="num"><input name={`r${i}`} aria-label={`Loss rate, ${NAME[b.band]}`} inputMode="decimal" className="input num ml-auto max-w-[90px]" defaultValue={b.rate} /></td><td className="num"><Money value={b.loss} /></td></tr>)}</tbody></table>
      <div className="flex justify-end border-t border-line p-4"><button className="btn">Recalculate</button></div></form></Card>
    <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3"><Stat label="Allowance needed" value={<Money value={p.required} />} /><Stat label="In the ledger now" value={<Money value={p.booked} />} /><Stat label={adj.lt(0) ? "Release to profit" : "Extra charge to profit"} value={<Money value={adj.abs().toFixed(2)} />} /></div>
    <p className="mt-3 text-[12.5px] text-muted">The starting rates are examples. Replace them with rates from your own collection history and outlook before relying on the figure.</p>
    <Card className="mt-4" title="Past adjustments"><table className="table"><thead><tr><th>Date</th><th className="num">Allowance needed</th><th className="num">Adjustment</th><th>Journal</th></tr></thead><tbody>{runs.length === 0 && <EmptyRow cols={4}>None posted yet.</EmptyRow>}{runs.map(({ r, journal }) => <tr key={r.id}><td>{fmtDate(r.asOf)}</td><td className="num"><Money value={r.required} /></td><td className="num"><Money value={r.adjustment} /></td><td><Link className="link code" href={`/gl/journals/${r.journalId}`}>{journal}</Link></td></tr>)}</tbody></table></Card>
    {offs.length > 0 && <Card className="mt-4" title="Bad debts written off"><table className="table"><thead><tr><th>Date</th><th>Customer</th><th>Invoice</th><th>Reason</th><th className="num">Amount</th></tr></thead><tbody>{offs.map(({ w, invoice, customer }) => <tr key={w.id}><td>{fmtDate(w.writeOffDate)}</td><td>{customer}</td><td><Link className="link code" href={`/ar/invoices/${w.invoiceId}`}>{invoice}</Link></td><td>{w.reason}</td><td className="num"><Money value={w.amount} /></td></tr>)}</tbody></table></Card>}
  </>);
}
