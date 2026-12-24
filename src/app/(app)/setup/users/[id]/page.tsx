import Link from "next/link";
import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { mfaRecoveryCodes, userResponsibilities, users } from "@/db/schema";
import { getCtx } from "@/lib/session";
import { resetUserMfaAction, unlockUserAction } from "@/app/actions";
import { ActionButton } from "@/components/client";
import { Badge, Card, Notice, PageHeader, fmtDate } from "@/components/ui";
import { UserForm } from "../user-form";

export default async function ManageUser({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ created?: string }> }) {
  const ctx = await getCtx();
  const { id } = await params;
  const { created } = await searchParams;
  const [u] = await ctx.db.select().from(users).where(and(eq(users.id, Number(id)), eq(users.companyId, ctx.companyId)));
  if (!u) notFound();
  const resps = await ctx.db.select().from(userResponsibilities).where(eq(userResponsibilities.userId, u.id));
  const codes = await ctx.db.select().from(mfaRecoveryCodes).where(eq(mfaRecoveryCodes.userId, u.id));
  const locked = !!u.lockedUntil && u.lockedUntil > new Date();
  const self = u.id === ctx.userId;
  return (
    <div className="max-w-5xl">
      <PageHeader title={u.name} subtitle={u.email} actions={<Link href="/setup/users" className="btn">Back to users</Link>} />
      {created && <div className="mb-4"><Notice tone="good">User created. Give them the temporary password privately; they choose their own at first sign-in{u.mfaRequired ? " and then set up two-factor sign-in" : ""}.</Notice></div>}
      <Card title="Security">
        <div className="grid grid-cols-1 gap-4 p-5 md:grid-cols-3">
          <div>
            <div className="label">Two-factor sign-in</div>
            <div className="mb-2">{u.totpEnabledAt ? <Badge tone="good">on since {fmtDate(u.totpEnabledAt)}</Badge> : u.mfaRequired ? <Badge tone="warn">required, not set up yet</Badge> : <Badge>off</Badge>}</div>
            {u.totpEnabledAt && <p className="mb-2 text-[12px] text-muted">{codes.filter((c) => !c.usedAt).length} recovery codes left</p>}
            {u.totpEnabledAt && <ActionButton action={resetUserMfaAction.bind(null, u.id)} variant="danger" confirm={`Reset two-factor sign-in for ${u.name}? They will be signed out${u.mfaRequired ? " and must set it up again" : ""}.`}>Reset two-factor</ActionButton>}
          </div>
          <div>
            <div className="label">Sign-in</div>
            <p className="text-[13px]">Last sign-in: {u.lastLoginAt ? fmtDate(u.lastLoginAt) : "never"}</p>
            {u.mustChangePassword && <p className="text-[12px] text-warn">Must replace temporary password at next sign-in</p>}
            {locked && <div className="mt-2"><ActionButton action={unlockUserAction.bind(null, u.id)}>Unlock account</ActionButton></div>}
          </div>
          <div>
            <div className="label">Status</div>
            {!u.isActive ? <Badge tone="bad">inactive</Badge> : locked ? <Badge tone="warn">locked until {u.lockedUntil!.toLocaleTimeString("en-PK", { hour: "2-digit", minute: "2-digit" })}</Badge> : <Badge tone="good">active</Badge>}
          </div>
        </div>
      </Card>
      <Card className="mt-4" title="Details, role and module access">
        <UserForm self={self} user={{ id: u.id, name: u.name, email: u.email, role: u.role, isActive: u.isActive, mfaRequired: u.mfaRequired, responsibilities: resps.map((r) => r.code) }} />
      </Card>
    </div>
  );
}
