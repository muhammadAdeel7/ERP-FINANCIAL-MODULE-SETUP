import { AddMany } from "@/components/add-many";
import Link from "next/link";
import { getCtx } from "@/lib/session";
import { formLookups, today } from "@/lib/lookups";
import { listTransfers } from "@/domain/cm/cash";
import { createTransferAction } from "@/app/actions";
import { SubmitForm } from "@/components/client";
import { Card, Empty, Field, Money, PageHeader, fmtDate } from "@/components/ui";

export default async function Transfers() {
  const ctx = await getCtx();
  const [rows, lk] = await Promise.all([listTransfers(ctx), formLookups(ctx)]);
  const name = new Map(lk.banks.map((b) => [b.id, b.name]));
  return (
    <>
      <PageHeader title="Bank transfers" subtitle="Move money between your own bank and cash accounts. Posts Dr receiving account / Cr paying account." actions={<AddMany kind="transfers" />} />
      <Card title="New transfer">
        <SubmitForm action={createTransferAction} submitLabel="Post transfer" resetOnSuccess className="p-4">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-5">
            <Field label="From"><select name="fromBankId" className="select">{lk.banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
            <Field label="To"><select name="toBankId" defaultValue={lk.banks[1]?.id} className="select">{lk.banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
            <Field label="Date"><input type="date" name="date" defaultValue={today()} required className="input" /></Field>
            <Field label="Amount"><input name="amount" required inputMode="decimal" className="input num" /></Field>
            <Field label="Reference"><input name="reference" className="input" placeholder="Cheque / IBFT ref" /></Field>
          </div>
        </SubmitForm>
      </Card>
      <Card className="mt-4" title="Transfers">{rows.length === 0 ? <Empty>No transfers yet.</Empty> : (
        <table className="table"><thead><tr><th>Number</th><th>Date</th><th>From</th><th>To</th><th>Reference</th><th className="num">Amount</th><th>Journal</th></tr></thead>
          <tbody>{rows.map((t) => <tr key={t.id}><td className="code">{t.number}</td><td>{fmtDate(t.transferDate)}</td><td>{name.get(t.fromBankId)}</td><td>{name.get(t.toBankId)}</td><td className="code">{t.reference}</td>
            <td className="num"><Money value={t.amount} /></td><td>{t.journalId && <Link className="link" href={`/gl/journals/${t.journalId}`}>View</Link>}</td></tr>)}</tbody></table>)}</Card>
    </>
  );
}
