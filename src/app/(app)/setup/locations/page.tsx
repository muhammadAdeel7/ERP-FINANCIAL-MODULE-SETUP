import { AddMany } from "@/components/add-many";
import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { locations } from "@/db/schema";
import { getCtx } from "@/lib/session";
import { saveLocationAction } from "@/app/actions";
import { SubmitForm } from "@/components/client";
import { Badge, Card, Field, PageHeader } from "@/components/ui";

const PROVINCES = [["sindh", "Sindh"], ["punjab", "Punjab"], ["kp", "Khyber Pakhtunkhwa"], ["balochistan", "Balochistan"], ["ict", "Islamabad Capital Territory"], ["gb", "Gilgit-Baltistan"], ["ajk", "Azad Jammu & Kashmir"]];

export default async function Locations({ searchParams }: { searchParams: Promise<{ edit?: string }> }) {
  const ctx = await getCtx();
  const { edit } = await searchParams;
  const rows = await ctx.db.select().from(locations).where(eq(locations.companyId, ctx.companyId)).orderBy(asc(locations.code));
  const e = rows.find((r) => String(r.id) === edit);
  return (
    <>
      <PageHeader title="Locations" subtitle="Branches and sites. The province decides which provincial services-tax authority applies to services supplied from there." actions={<AddMany kind="locations" />} />
      <Card><table className="table"><thead><tr><th>Code</th><th>Name</th><th>Province</th><th>Status</th><th></th></tr></thead>
        <tbody>{rows.map((d) => <tr key={d.id}><td className="code">{d.code}</td><td>{d.name}</td><td>{PROVINCES.find((p) => p[0] === d.province)?.[1]}</td><td>{d.isActive ? <Badge tone="good">active</Badge> : <Badge tone="bad">inactive</Badge>}</td><td><Link className="link" href={`?edit=${d.id}`}>Edit</Link></td></tr>)}</tbody></table></Card>
      <Card className="mt-4" title={e ? `Edit ${e.code}` : "New location"} actions={e && <Link className="link text-[13px]" href="/setup/locations">New instead</Link>}>
        <SubmitForm key={e?.id ?? "new"} action={saveLocationAction} className="p-4" resetOnSuccess={!e}>
          {e && <input type="hidden" name="id" value={e.id} />}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
            <Field label="Code"><input name="code" required defaultValue={e?.code} className="input" /></Field>
            <Field label="Name"><input name="name" required defaultValue={e?.name} className="input" /></Field>
            <Field label="Province"><select name="province" defaultValue={e?.province ?? "sindh"} className="select">{PROVINCES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
            <label className="flex items-center gap-2 pt-5 text-[13px]"><input type="checkbox" name="isActive" defaultChecked={e?.isActive ?? true} /> Active</label>
          </div>
        </SubmitForm>
      </Card>
    </>
  );
}
