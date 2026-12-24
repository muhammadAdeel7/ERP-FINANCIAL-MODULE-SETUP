import Link from "next/link";
import { and, asc, eq, inArray, ne } from "drizzle-orm";
import { users } from "@/db/schema";
import { getCtx } from "@/lib/session";
import { today } from "@/lib/lookups";
import { canOpen } from "@/lib/responsibilities";
import { can } from "@/domain/core/permissions";
import { DOCUMENTS, listDelegations, waitingList } from "@/domain/workflow";
import { delegateAction, endDelegationAction } from "@/app/module-actions";
import { ActionButton } from "@/components/client";
import { FormCard, Inp, Sel, Tbl, opts } from "@/components/kit";
import { Badge, Card, Money, PageHeader, fmtDate } from "@/components/ui";

export default async function Waiting() {
  const ctx = await getCtx(), now = today(), [all, away, people] = await Promise.all([waitingList(ctx, now), listDelegations(ctx, now), ctx.db.select({ id: users.id, name: users.name }).from(users).where(and(eq(users.companyId, ctx.companyId), eq(users.isActive, true), inArray(users.role, ["admin", "approver"]), ne(users.id, ctx.userId))).orderBy(asc(users.name))]), rows = all.filter((w) => canOpen(w.href, ctx.responsibilities, ctx.role));
  return (<>
    <PageHeader title="Waiting for approval" subtitle="Every document waiting for a signature in the areas you can open, the longest first." actions={<Link className="btn" href="/approvals">Period and tax requests</Link>} />
    <Card><Tbl head={["Document", "Kind", "Prepared by", "Signature", "Next to sign", "#Waiting", "#Amount"]} empty="Nothing is waiting." rows={rows.map((w) => [<Link key="l" className="link code" href={w.href}>{w.number}</Link>, DOCUMENTS[w.document], w.preparedBy, w.signature, w.next, <span key="d">{w.days} day{w.days === 1 ? "" : "s"}{w.late && <> <Badge tone="bad">late</Badge></>}</span>, <Money key="a" value={w.amount} blankZero />])} /></Card>
    <Card className="mt-4" title="People signing for someone else"><Tbl head={["For", "Signed by", "From", "To", "Why", ""]} empty="Nobody has handed over their approvals." rows={away.map(({ d, from, to }) => [from, to, fmtDate(d.startDate), fmtDate(d.endDate), d.reason, d.fromUserId === ctx.userId || ctx.role === "admin" ? <ActionButton key="e" action={endDelegationAction.bind(null, d.id)}>End</ActionButton> : ""])} /></Card>
    {can(ctx, "payment.approve") && <FormCard id={String(away.length)} title="Hand over my approvals while I am away" action={delegateAction} submit="Hand over" note="They sign the levels that name you. They still cannot approve anything they prepared themselves."><Sel name="toUserId" label="To" required options={opts(people)} /><Inp name="startDate" label="From" type="date" value={now} required /><Inp name="endDate" label="To" type="date" required /><Inp name="reason" label="Reason" required /></FormCard>}
  </>);
}
