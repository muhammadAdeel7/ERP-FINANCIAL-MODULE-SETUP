import Link from "next/link";
import { getCtx } from "@/lib/session";
import { formLookups, today } from "@/lib/lookups";
import { can } from "@/domain/core/permissions";
import { listAdvances } from "@/domain/expenses";
import { D, formatMoney } from "@/domain/money";
import { giveAdvanceAction, returnAdvanceAction } from "@/app/enterprise-actions";
import { SubmitForm } from "@/components/client";
import { Badge, Card, EmptyRow, Field, Money, PageHeader, fmtDate } from "@/components/ui";

export default async function Advances() {
  const ctx = await getCtx(), rows = await listAdvances(ctx), lk = await formLookups(ctx), open = rows.filter((a) => D(a.amount).gt(a.settled));
  const bank = <Field label="Bank or cash account"><select name="bankAccountId" className="select">{lk.banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>, date = <Field label="Date"><input type="date" name="date" required className="input" defaultValue={today()} /></Field>, amount = <Field label="Amount (Rs)"><input name="amount" required inputMode="decimal" className="input num" /></Field>;
  return (<>
    <PageHeader title="Staff advances" subtitle="Money given before it is spent. It is cleared by an expense claim or by returning what is left." />
    <Card><table className="table"><thead><tr><th>Advance</th><th>Employee</th><th>Purpose</th><th>Date</th><th className="num">Given</th><th className="num">Outstanding</th><th>Status</th></tr></thead><tbody>{rows.length === 0 && <EmptyRow cols={7}>No advances yet.</EmptyRow>}
      {rows.map((a) => { const left = D(a.amount).minus(a.settled); return <tr key={a.id}><td>{a.journalId ? <Link className="link code" href={`/gl/journals/${a.journalId}`}>{a.number}</Link> : <span className="code">{a.number}</span>}</td><td>{a.employee}</td><td>{a.purpose}</td><td>{fmtDate(a.advanceDate)}</td><td className="num"><Money value={a.amount} /></td><td className="num"><Money value={left.toFixed(2)} /></td><td><Badge tone={left.gt(0) ? "warn" : "good"}>{left.gt(0) ? "open" : "settled"}</Badge></td></tr>; })}</tbody></table></Card>
    {can(ctx, "expense.pay") && <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Card title="Give an advance"><SubmitForm action={giveAdvanceAction} submitLabel="Record advance" resetOnSuccess className="p-4"><div className="grid grid-cols-2 gap-3"><Field label="Employee"><input name="employee" required className="input" /></Field><Field label="Purpose"><input name="purpose" required className="input" /></Field>{date}{amount}{bank}</div></SubmitForm></Card>
      {open.length > 0 && <Card title="Money returned"><SubmitForm action={returnAdvanceAction} submitLabel="Record return" resetOnSuccess className="p-4"><div className="grid grid-cols-2 gap-3"><Field label="Advance"><select name="advanceId" className="select">{open.map((a) => <option key={a.id} value={a.id}>{a.number}, {a.employee}, Rs {formatMoney(D(a.amount).minus(a.settled))}</option>)}</select></Field>{date}{amount}{bank}</div></SubmitForm></Card>}</div>}
  </>);
}
