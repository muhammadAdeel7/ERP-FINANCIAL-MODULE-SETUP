import Link from "next/link";
import { getCtx } from "@/lib/session";
import { formLookups, today } from "@/lib/lookups";
import { bankFile } from "@/domain/cm/treasury";
import { DateRange } from "@/components/date-range";
import { isDate, plusDays } from "@/domain/core/dates";
import { Sel, Tbl, opts } from "@/components/kit";
import { Card, Money, Notice, PageHeader, fmtDate } from "@/components/ui";

export default async function BankFile({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; bank?: string }> }) {
  const ctx = await getCtx(), sp = await searchParams, lk = await formLookups(ctx), to = isDate(sp.to) ? sp.to : today(), from = isDate(sp.from) ? sp.from : plusDays(to, -7), bank = Number(sp.bank) || lk.banks[0]?.id || 0, x = await bankFile(ctx, bank, from, to);
  return (<>
    <PageHeader title="Bank payment file" subtitle="Posted payments as a file for your bank's bulk upload. Only supplier accounts that a second person approved are used." actions={<><Link className="btn" href="/registers/supplier-banks">Supplier bank accounts</Link>{x.ready.length > 0 && <a className="btn btn-primary" href={`/ap/payments/bank-file/export?bank=${bank}&from=${from}&to=${to}`}>Download file</a>}</>} />
    <DateRange from={from} to={to}><Sel name="bank" label="Paid from" blank={null} options={opts(lk.banks)} value={bank} /></DateRange>
    {x.missing.length > 0 && <div className="mb-4"><Notice>{x.missing.length} payment(s) are left out because the supplier has no approved bank account: {x.missing.slice(0, 5).map((m) => `${m.number} ${m.party}`).join(", ")}{x.missing.length > 5 ? "…" : ""}.</Notice></div>}
    <Card><Tbl head={["Payment", "Date", "Account title", "Bank", "IBAN", "#Amount"]} empty="No payments ready in these dates." rows={x.ready.map((r) => [r.reference, fmtDate(r.date), r.beneficiary, r.bank, <span key="i" className="code">{r.iban}</span>, <Money key="m" value={r.amount} />])} /></Card>
    <p className="mt-3 text-[12.5px] text-muted">Banks differ in the columns they accept, so you may need to rearrange the file. Check that payments already sent are not uploaded again.</p>
  </>);
}
