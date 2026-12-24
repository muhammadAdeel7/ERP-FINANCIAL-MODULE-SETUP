import { AddMany } from "@/components/add-many";
import Link from "next/link";
import { getCtx } from "@/lib/session";
import { today } from "@/lib/lookups";
import { can } from "@/domain/core/permissions";
import { listBanks } from "@/domain/cm/cash";
import { CURRENCIES, listRates, listRevaluations } from "@/domain/fx";
import { D } from "@/domain/money";
import { revalueAction, saveRateAction } from "@/app/enterprise-actions";
import { SubmitForm } from "@/components/client";
import { Card, EmptyRow, Field, Money, Notice, PageHeader, fmtDate } from "@/components/ui";

export default async function Rates() {
  const ctx = await getCtx(), rates = await listRates(ctx), revs = await listRevaluations(ctx), banks = (await listBanks(ctx)).filter(({ b }) => b.currency !== "PKR" && b.isActive), edit = can(ctx, "fx.manage"), date = <Field label="Date"><input type="date" name="date" required className="input" defaultValue={today()} /></Field>;
  return (<>
    <PageHeader title="Exchange rates and revaluation" subtitle="The ledger is kept in rupees. At month end, foreign bank accounts are restated at the closing rate and the difference goes to profit or loss." actions={<AddMany kind="rates" />} />
    {edit && <div className="mb-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Card title="Enter a rate"><SubmitForm action={saveRateAction} submitLabel="Save rate" className="p-4"><div className="grid grid-cols-2 gap-3"><Field label="Currency"><select name="currency" className="select">{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select></Field>{date}<Field label="Rupees for one unit"><input name="rate" required inputMode="decimal" className="input num" /></Field><Field label="Source"><input name="source" className="input" placeholder="State Bank closing rate" /></Field></div></SubmitForm></Card>
      <Card title="Revalue a bank account">{banks.length === 0 ? <div className="p-4"><Notice tone="info">No foreign-currency bank accounts yet. Set the currency of an account in Bank accounts.</Notice></div> : <SubmitForm action={revalueAction} submitLabel="Post revaluation" className="p-4"><div className="grid grid-cols-2 gap-3"><Field label="Bank account"><select name="bankAccountId" className="select">{banks.map(({ b }) => <option key={b.id} value={b.id}>{b.name} ({b.currency})</option>)}</select></Field>{date}<Field label="Statement balance, in its own currency"><input name="foreignBalance" required inputMode="decimal" className="input num" /></Field></div></SubmitForm>}</Card></div>}
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Card title="Rates"><table className="table"><thead><tr><th>Date</th><th>Currency</th><th className="num">Rupees</th><th>Source</th></tr></thead><tbody>{rates.length === 0 && <EmptyRow cols={4}>No rates entered yet.</EmptyRow>}{rates.map((r) => <tr key={r.id}><td>{fmtDate(r.rateDate)}</td><td>{r.currency}</td><td className="num">{D(r.rate).toString()}</td><td>{r.source}</td></tr>)}</tbody></table></Card>
      <Card title="Revaluations"><table className="table"><thead><tr><th>Date</th><th>Account</th><th className="num">Balance</th><th className="num">Gain or (loss)</th><th>Journal</th></tr></thead><tbody>{revs.length === 0 && <EmptyRow cols={5}>None posted yet.</EmptyRow>}{revs.map(({ v, bank, journal }) => <tr key={v.id}><td>{fmtDate(v.asOf)}</td><td>{bank}</td><td className="num">{v.currency} <Money value={v.foreignBalance} /></td><td className="num"><Money value={v.difference} /></td><td><Link className="link code" href={`/gl/journals/${v.journalId}`}>{journal}</Link></td></tr>)}</tbody></table></Card></div>
  </>);
}
