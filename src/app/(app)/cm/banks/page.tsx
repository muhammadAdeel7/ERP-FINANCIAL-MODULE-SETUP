import { AddMany } from "@/components/add-many";
import Link from "next/link";
import { getCtx } from "@/lib/session";
import { formLookups } from "@/lib/lookups";
import { listBanks } from "@/domain/cm/cash";
import { saveBankAction } from "@/app/actions";
import { CURRENCIES } from "@/domain/fx";
import { SubmitForm } from "@/components/client";
import { Badge, Card, Field, PageHeader } from "@/components/ui";

export default async function Banks({ searchParams }: { searchParams: Promise<{ edit?: string }> }) {
  const ctx = await getCtx();
  const { edit } = await searchParams;
  const [banks, lk] = await Promise.all([listBanks(ctx), formLookups(ctx)]);
  const e = banks.find((b) => String(b.b.id) === edit)?.b;
  const cashAccounts = lk.accounts.filter((a) => /^10/.test(a.code));
  const shared = new Set(banks.map((b) => b.b.glAccountId).filter((id, i, all) => all.indexOf(id) !== i));
  return (
    <>
      <PageHeader title="Bank accounts" subtitle="Each bank or cash account and the GL account its transactions post to. Give each bank its own GL account so it can be reconciled on its own." actions={<AddMany kind="banks" />} />
      <Card>
        <table className="table">
          <thead><tr><th>Name</th><th>Bank</th><th>IBAN</th><th>Currency</th><th>GL account</th><th>Status</th><th></th></tr></thead>
          <tbody>{banks.map(({ b, glCode, glName }) => <tr key={b.id}><td>{b.name}</td><td>{b.bankName}</td><td className="code">{b.iban}</td><td>{b.currency}</td>
            <td><span className="code">{glCode}</span> {glName} {shared.has(b.glAccountId) && <Badge tone="warn">shared</Badge>}</td>
            <td>{b.isActive ? <Badge tone="good">active</Badge> : <Badge tone="bad">inactive</Badge>}</td><td><Link className="link" href={`?edit=${b.id}`}>Edit</Link></td></tr>)}</tbody>
        </table>
      </Card>
      <Card className="mt-4" title={e ? `Edit ${e.name}` : "New bank account"} actions={e && <Link className="link text-[13px]" href="/cm/banks">New instead</Link>}>
        <SubmitForm key={e?.id ?? "new"} action={saveBankAction} className="p-4">
          {e && <input type="hidden" name="id" value={e.id} />}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <Field label="Name"><input name="name" required defaultValue={e?.name} className="input" /></Field>
            <Field label="Bank"><input name="bankName" defaultValue={e?.bankName ?? ""} className="input" /></Field>
            <Field label="IBAN"><input name="iban" defaultValue={e?.iban ?? ""} className="input code" placeholder="PK36MEZN0001234567890123" /></Field>
            <Field label="Currency"><select name="currency" defaultValue={e?.currency ?? "PKR"} className="select">{["PKR", ...CURRENCIES].map((c) => <option key={c}>{c}</option>)}</select></Field>
            <Field label="GL account"><select name="glAccountId" defaultValue={e?.glAccountId} className="select">{cashAccounts.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}</select></Field>
            <label className="flex items-center gap-2 pt-5 text-[13px]"><input type="checkbox" name="isActive" defaultChecked={e?.isActive ?? true} /> Active</label>
          </div>
        </SubmitForm>
      </Card>
    </>
  );
}
