import { and, desc, eq } from "drizzle-orm";
import { auditLog, users } from "@/db/schema";
import { getCtx } from "@/lib/session";
import { Card, PageHeader } from "@/components/ui";

export default async function Audit({ searchParams }: { searchParams: Promise<{ entity?: string }> }) {
  const { entity } = await searchParams;
  const ctx = await getCtx();
  const rows = await ctx.db.select({ a: auditLog, u: users.name }).from(auditLog).leftJoin(users, eq(users.id, auditLog.userId))
    .where(and(eq(auditLog.companyId, ctx.companyId), entity ? eq(auditLog.entity, entity) : undefined)).orderBy(desc(auditLog.id)).limit(500);
  const ents = ["journal", "ar_invoice", "ar_receipt", "ap_bill", "ap_payment", "party", "period", "tax_period", "tax_code", "wht_challan"];
  return (<>
    <PageHeader title="Audit log" subtitle="Append-only: the database rejects any update or delete. Who did what, when, with old and new values." />
    <div className="mb-3 flex flex-wrap gap-1.5"><a href="?" className={`btn !py-1 ${!entity ? "!border-brand !text-brand" : ""}`}>All</a>{ents.map((e) => <a key={e} href={`?entity=${e}`} className={`btn !py-1 ${entity === e ? "!border-brand !text-brand" : ""}`}>{e.replace("_", " ")}</a>)}</div>
    <Card><table className="table"><thead><tr><th>When</th><th>User</th><th>Record</th><th>Action</th><th>Reason</th><th>Change</th></tr></thead>
      <tbody>{rows.map(({ a, u }) => <tr key={a.id}>
        <td className="whitespace-nowrap text-[12px]">{a.at.toISOString().replace("T", " ").slice(0, 19)}</td><td>{u ?? "system"}</td><td className="code">{a.entity} #{a.entityId ?? "—"}</td><td>{a.action}</td><td className="text-[12px]">{a.reason}</td>
        <td><details><summary className="cursor-pointer text-[12px] text-muted">view</summary><pre className="code mt-1 max-h-60 max-w-[520px] overflow-auto whitespace-pre-wrap rounded bg-paper p-2 text-[11px]">{JSON.stringify({ old: a.oldValues, new: a.newValues }, null, 2)}</pre></details></td></tr>)}</tbody></table></Card>
  </>);
}
