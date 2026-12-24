import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { users } from "@/db/schema";
import { resetUserMfaAction } from "@/app/actions";
import { getCtx } from "@/lib/session";
import { ActionButton } from "@/components/client";
import { Badge, Card, Notice, PageHeader, fmtDate } from "@/components/ui";

export default async function TwoFactor() {
  const ctx = await getCtx();
  const rows = await ctx.db.select().from(users).where(eq(users.companyId, ctx.companyId)).orderBy(asc(users.name));
  const on = rows.filter((u) => u.totpEnabledAt).length;
  const pending = rows.filter((u) => u.mfaRequired && !u.totpEnabledAt).length;
  return (<>
    <PageHeader title="Two-factor sign-in" subtitle="A six-digit code from an authenticator app, asked for after the password." />
    <div className="mb-4 space-y-2">
      <Notice tone={on === rows.length ? "good" : "info"}>{on} of {rows.length} users have two-factor sign-in on{pending ? `; ${pending} must set it up at their next sign-in` : ""}.</Notice>
      <p className="text-[12.5px] text-muted">To make it compulsory for someone, open them in User access and tick “Require two-factor sign-in”. Each person sets up their own under <Link className="link" href="/account/security">Security &amp; 2FA</Link>.</p>
    </div>
    <Card><table className="table">
      <thead><tr><th>User</th><th>Two-factor</th><th>Required</th><th></th></tr></thead>
      <tbody>{rows.map((u) => (
        <tr key={u.id}>
          <td><div className="font-medium">{u.name}</div><div className="text-[12px] text-muted">{u.email}</div></td>
          <td>{u.totpEnabledAt ? <Badge tone="good">on since {fmtDate(u.totpEnabledAt)}</Badge> : u.mfaRequired ? <Badge tone="warn">not set up yet</Badge> : <Badge>off</Badge>}</td>
          <td>{u.mfaRequired ? "Yes" : "No"}</td>
          <td className="whitespace-nowrap text-right">
            {u.totpEnabledAt && u.id !== ctx.userId && <ActionButton action={resetUserMfaAction.bind(null, u.id)} variant="danger" confirm={`Reset two-factor sign-in for ${u.name}? They will be signed out${u.mfaRequired ? " and must set it up again" : ""}.`}>Reset</ActionButton>}{" "}
            <Link className="link ml-2" href={`/setup/users/${u.id}`}>Manage</Link>
          </td>
        </tr>))}</tbody>
    </table></Card>
  </>);
}
