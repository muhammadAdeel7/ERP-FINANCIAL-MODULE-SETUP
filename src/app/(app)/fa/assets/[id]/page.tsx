import { Files } from "@/components/files";
import { RecordHistory } from "@/components/history";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getCtx } from "@/lib/session";
import { formLookups, today } from "@/lib/lookups";
import { getAsset, taxWdv, taxCosts } from "@/domain/fa/assets";
import { D } from "@/domain/money";
import { retireAssetAction } from "@/app/actions";
import { SubmitForm } from "@/components/client";
import { Card, Field, Money, PageHeader, Status, fmtDate } from "@/components/ui";
import { AssetChanges } from "./changes";

export default async function AssetDetail({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await getCtx();
  const { id } = await params;
  const x = await getAsset(ctx, Number(id));
  if (!x) notFound();
  const lk = await formLookups(ctx);
  const { a, c } = x;
  const nbv = a.status === "retired" ? D(0) : D(a.cost).minus(a.accumulatedDepr);
  const tax = taxWdv((await taxCosts(ctx))(a), c.taxRate, a.inServiceDate, today());
  const row = (k: string, v: React.ReactNode) => <div className="flex justify-between gap-4 py-1"><dt className="text-muted">{k}</dt><dd className="text-right">{v}</dd></div>;
  return (
    <>
      <PageHeader title={`Asset ${a.number}`} subtitle={<>{a.description} · <Status value={a.status} /></>} actions={<Link className="btn" href="/fa/assets">Back to workbench</Link>} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card title="Asset"><dl className="px-4 py-3 text-[13px]">
          {row("Category", `${c.code} · ${c.name}`)}{row("Tag / serial", [a.tagNo, a.serialNo].filter(Boolean).join(" / ") || "—")}
          {row("Department", x.department ?? "—")}{row("Location", x.location ?? "—")}{row("Custodian", a.custodian ?? "—")}
          {row("Supplier", x.vendor ?? "—")}{a.invoiceNo && row("Supplier invoice", `${a.invoiceNo}${a.invoiceDate ? ` of ${fmtDate(a.invoiceDate)}` : ""}`)}{row("Source", x.billNo ? <Link className="link" href={`/ap/bills/${a.apBillId}`}>{x.billNo}</Link> : a.additionJournalId ? <Link className="link" href={`/gl/journals/${a.additionJournalId}`}>Manual addition</Link> : "—")}
        </dl></Card>
        <Card title="Book value"><dl className="px-4 py-3 text-[13px]">
          {row("In service", fmtDate(a.inServiceDate))}{row("Method", a.method.replace(/_/g, " ") + (a.unitsTotal ? ` · ${Number(a.unitsTotal).toLocaleString("en-US")} units in its life` : a.lifeMonths ? ` · ${a.lifeMonths} months` : a.rbRate ? ` · ${Number(a.rbRate)}% a year` : ""))}
          {row("Cost", <Money value={a.cost} />)}{row("Residual value", <Money value={a.residualValue} />)}
          {row("Accumulated depreciation", <Money value={a.accumulatedDepr} />)}{row("Depreciated through", a.deprThrough ? fmtDate(a.deprThrough) : "not yet")}
          {row(<b>Net book value</b> as unknown as string, <b><Money value={nbv.toFixed(2)} /></b>)}
        </dl></Card>
        <Card title="Tax value (Third Schedule)"><dl className="px-4 py-3 text-[13px]">
          {row("Tax depreciation rate", c.taxRate ? `${Number(c.taxRate)}%` : "not depreciable")}
          {row("WDV at start of tax year", <Money value={tax.wdvOpening} />)}{row("Allowance this tax year", <Money value={tax.currentYear} />)}
          {row("WDV at end of tax year", <Money value={tax.wdvClosing} />)}
          <p className="mt-2 text-[12px] text-muted">Normal depreciation on written-down value, full year in the year of first use. Initial allowance not modelled — verify with your tax adviser.</p>
        </dl></Card>
      </div>
      <Card className="mt-4" title="Depreciation history">
        {x.history.length === 0 ? <div className="px-4 py-4 text-[13px] text-muted">No depreciation posted yet.</div> : (
          <table className="table"><thead><tr><th>Period</th><th>Journal</th><th className="num">Amount</th></tr></thead>
            <tbody>{x.history.map((h) => <tr key={h.period}><td>{h.period}</td><td>{h.journalId && <Link className="link" href={`/gl/journals/${h.journalId}`}>View</Link>}</td><td className="num"><Money value={h.amount} /></td></tr>)}</tbody></table>)}
      </Card>
      {a.status === "retired" ? (
        <Card className="mt-4" title="Retirement"><div className="px-4 py-3 text-[13px]">Retired on {fmtDate(a.retiredOn)} for <Money value={a.proceeds} />. {a.retirementJournalId && <Link className="link" href={`/gl/journals/${a.retirementJournalId}`}>View journal</Link>}</div></Card>
      ) : (
        <Card className="mt-4" title="Retire or sell this asset">
          <SubmitForm action={retireAssetAction.bind(null, a.id)} submitLabel="Retire and post" className="p-4">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
              <Field label="Retirement date"><input name="date" type="date" defaultValue={today()} required className="input" /></Field>
              <Field label="Sale proceeds (0 if scrapped)"><input name="proceeds" defaultValue="0" inputMode="decimal" className="input num" /></Field>
              <Field label="Proceeds received in"><select name="bankAccountId" className="select"><option value="">—</option>{lk.banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
              <Field label="Reason"><input name="reason" required className="input" placeholder="Sold, scrapped, stolen…" /></Field>
            </div>
            <p className="mt-2 text-[12px] text-muted">Depreciation must be run up to the month before retirement. The difference between proceeds and net book value posts to 7030 gain or 7130 loss on disposal.</p>
          </SubmitForm>
        </Card>
      )}
      <AssetChanges ctx={ctx} a={a} />
      <Files ctx={ctx} entity="fixed_asset" id={Number(id)} />
      <RecordHistory ctx={ctx} entity="fixed_asset" id={Number(id)} />
    </>
  );
}
