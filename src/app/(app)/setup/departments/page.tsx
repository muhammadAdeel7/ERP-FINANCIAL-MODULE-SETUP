import { AddMany } from "@/components/add-many";
import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { departments } from "@/db/schema";
import { getCtx } from "@/lib/session";
import { saveDepartmentAction } from "@/app/actions";
import { SubmitForm } from "@/components/client";
import { Badge, Card, Field, PageHeader } from "@/components/ui";

export default async function Departments({ searchParams }: { searchParams: Promise<{ edit?: string }> }) {
  const ctx = await getCtx();
  const { edit } = await searchParams;
  const rows = await ctx.db.select().from(departments).where(eq(departments.companyId, ctx.companyId)).orderBy(asc(departments.code));
  const e = rows.find((r) => String(r.id) === edit);
  return (
    <>
      <PageHeader title="Departments" subtitle="The department segment on every journal line. Used for cost reporting and the department dashboards." actions={<AddMany kind="departments" />} />
      <Card><table className="table"><thead><tr><th>Code</th><th>Name</th><th>Status</th><th></th></tr></thead>
        <tbody>{rows.map((d) => <tr key={d.id}><td className="code">{d.code}</td><td>{d.name}</td><td>{d.isActive ? <Badge tone="good">active</Badge> : <Badge tone="bad">inactive</Badge>}</td><td><Link className="link" href={`?edit=${d.id}`}>Edit</Link></td></tr>)}</tbody></table></Card>
      <Card className="mt-4" title={e ? `Edit ${e.code}` : "New department"} actions={e && <Link className="link text-[13px]" href="/setup/departments">New instead</Link>}>
        <SubmitForm key={e?.id ?? "new"} action={saveDepartmentAction} className="p-4" resetOnSuccess={!e}>
          {e && <input type="hidden" name="id" value={e.id} />}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
            <Field label="Code"><input name="code" required defaultValue={e?.code} className="input" /></Field>
            <Field label="Name" className="md:col-span-2"><input name="name" required defaultValue={e?.name} className="input" /></Field>
            <label className="flex items-center gap-2 pt-5 text-[13px]"><input type="checkbox" name="isActive" defaultChecked={e?.isActive ?? true} /> Active</label>
          </div>
        </SubmitForm>
      </Card>
    </>
  );
}
