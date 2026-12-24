import Link from "next/link";
import { asc, eq, inArray } from "drizzle-orm";
import { userResponsibilities, users } from "@/db/schema";
import { getCtx } from "@/lib/session";
import { RESPONSIBILITIES } from "@/lib/responsibilities";
import { Icon } from "@/components/icons";
import { Badge, Card, PageHeader, fmtDate } from "@/components/ui";
import { ROLES } from "@/lib/roles";

export default async function Users() {
  const ctx = await getCtx();
  const rows = await ctx.db.select().from(users).where(eq(users.companyId, ctx.companyId)).orderBy(asc(users.name));
  const resps = rows.length ? await ctx.db.select().from(userResponsibilities).where(inArray(userResponsibilities.userId, rows.map((r) => r.id))) : [];
  const respOf = (id: number) => resps.filter((r) => r.userId === id).map((r) => r.code);
  const now = new Date();
  const withMfa = rows.filter((u) => u.totpEnabledAt).length;
  return (
    <>
      <PageHeader title="User access" subtitle="Who can sign in, and which modules each person can open. What they may do inside a module is set by their role (see User rights)."
        actions={<Link href="/setup/users/new" className="btn btn-primary"><Icon name="plus" size={15} />Add user</Link>} />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        {[["Users", rows.length], ["Active", rows.filter((u) => u.isActive).length], ["Two-factor on", `${withMfa} of ${rows.length}`],
          ["Locked now", rows.filter((u) => u.lockedUntil && u.lockedUntil > now).length]].map(([l, v]) => (
          <div key={l as string} className="card px-4 py-3"><div className="text-[12px] text-muted">{l}</div><div className="text-[20px] font-semibold text-navy">{v}</div></div>
        ))}
      </div>
      <Card><div className="overflow-x-auto"><table className="table">
        <thead><tr><th>User</th><th>Role</th><th>Can open</th><th>Last sign-in</th><th>Status</th><th></th></tr></thead>
        <tbody>{rows.map((u) => (
          <tr key={u.id}>
            <td><div className="font-medium text-ink">{u.name}</div><div className="text-[12px] text-muted">{u.email}</div></td>
            <td>{ROLES.find((r) => r[0] === u.role)?.[1]}</td>
            <td className="min-w-[240px]"><div className="flex max-w-[380px] flex-wrap gap-1">{respOf(u.id).map((c) => <Badge key={c} tone="info">{RESPONSIBILITIES.find((r) => r.code === c)?.short ?? c}</Badge>)}</div></td>
            <td>{u.lastLoginAt ? fmtDate(u.lastLoginAt) : <span className="text-muted">never</span>}</td>
            <td>{!u.isActive ? <Badge tone="bad">inactive</Badge> : u.lockedUntil && u.lockedUntil > now ? <Badge tone="warn">locked</Badge>
              : u.mustChangePassword ? <Badge tone="warn">temporary password</Badge> : <Badge tone="good">active</Badge>}</td>
            <td><Link className="link" href={`/setup/users/${u.id}`}>Manage</Link></td>
          </tr>))}</tbody>
      </table></div></Card>
    </>
  );
}
