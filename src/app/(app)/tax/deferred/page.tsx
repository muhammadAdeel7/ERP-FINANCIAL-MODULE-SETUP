import { getCtx } from "@/lib/session";
import { can } from "@/domain/core/permissions";
import { DomainError } from "@/domain/core/errors";
import { deferredTax } from "@/domain/tax/deferred";
import { deferredTaxAction } from "@/app/module-actions";
import { ActionButton } from "@/components/client";
import { reportDates } from "@/components/date-range";
import { Inp, Stats, Tbl } from "@/components/kit";
import { Card, Money, Notice, PageHeader, Stat } from "@/components/ui";

export default async function Deferred({ searchParams }: { searchParams: Promise<{ date?: string; rate?: string }> }) {
  const ctx = await getCtx(), sp = await searchParams, date = sp.date || (await reportDates(ctx, {})).to, rate = sp.rate || "29", x = await deferredTax(ctx, date, rate).catch((e) => { if (e instanceof DomainError) return e.message; throw e; });
  return (<>
    <PageHeader title="Deferred tax" subtitle="Tax on the timing differences between your books and the tax return (IAS 12)." /><form className="mb-4 flex flex-wrap items-end gap-2"><Inp name="date" label="At" type="date" value={date} /><Inp name="rate" label="Tax rate %" type="amount" value={rate} /><button className="btn">Work out</button></form>
    {typeof x === "string" ? <Notice tone="bad">{x}</Notice> : <><Stats><Stat label={Number(x.needed) >= 0 ? "Deferred tax liability needed" : "Deferred tax asset needed"} value={<Money value={Math.abs(Number(x.needed)).toFixed(2)} />} /><Stat label="In the ledger now (net liability)" value={<Money value={x.held} />} /><Stat label="To post" value={<Money value={x.change} />} hint="Positive increases tax expense" /></Stats>
      <Card actions={can(ctx, "close.review") && Number(x.change) !== 0 && <ActionButton variant="primary" action={deferredTaxAction.bind(null, x.asOf, x.rate)} confirm={`Post Rs ${x.change} to deferred tax at ${x.asOf}?`}>Post difference</ActionButton>} title="Timing differences"><Tbl head={["", "#In the books", "#For tax", "#Difference", `#Tax at ${x.rate}%`]} empty="" rows={x.rows.map((r) => [r.label, <Money key="b" value={r.book} />, <Money key="t" value={r.tax} />, <Money key="d" value={r.difference} />, <Money key="e" value={r.effect} />])} foot={["Total", "", "", "", <Money key="n" value={x.needed} />]} /></Card>
      <p className="mt-3 text-[12.5px] text-muted">Uses the assets&apos; book values as they stand today, so run depreciation up to the date first. Check the rate with your tax adviser. Unused losses, minimum tax credits and income under a final tax regime are not included; add them by journal.</p></>}
  </>);
}
