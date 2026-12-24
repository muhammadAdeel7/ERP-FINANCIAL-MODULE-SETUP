import Link from "next/link";
import { getCtx } from "@/lib/session";
import { getInbox } from "@/lib/inbox";
import { canOpen } from "@/lib/responsibilities";
import { can } from "@/domain/core/permissions";
import { KIND_LABEL, listApprovals } from "@/domain/approvals";
import { INBOX_KINDS } from "@/domain/approval-inbox";
import { ApprovalList } from "@/components/approval-list";
import { Icon } from "@/components/icons";
import { PageHeader, Status, fmtDate } from "@/components/ui";

const box = "mb-4 overflow-hidden rounded-[28px] border border-line bg-panel";
const head = "px-6 pb-3 pt-5 text-[16px] font-semibold text-navy";

export default async function Approvals() {
  const ctx = await getCtx();
  const [all, decided] = await Promise.all([getInbox(), listApprovals(ctx, { status: "decided" })]);
  const items = all.map((i) => ({ ...i, label: INBOX_KINDS[i.kind].label, effect: INBOX_KINDS[i.kind].effect }));
  const todo = items.filter((i) => !i.blocked), others = items.filter((i) => i.blocked);
  const past = decided.filter((x) => can(ctx, "approval.decide") || x.r.requestedBy === ctx.userId);
  return (
    <>
      <PageHeader title="Approvals" subtitle="Everything waiting for a decision. Nothing takes effect until it is approved."
        actions={can(ctx, "payment.approve") && canOpen("/approvals/waiting", ctx.responsibilities, ctx.role) && <Link className="rounded-full border border-line bg-panel px-4 py-2 text-[13px] text-ink transition-colors duration-200 hover:bg-brand-soft hover:text-navy" href="/approvals/waiting">Hand over while away</Link>} />
      <section className={box}>
        <h2 className={head}>For you to decide</h2>
        {/* Stays on screen when empty, so the message about the last decision is not lost. */}
        <ApprovalList items={todo} />
        {todo.length === 0 && (
          <div className="flex flex-col items-center gap-3 px-6 pb-10 pt-2 text-center text-[13.5px] text-muted">
            <span className="grid h-12 w-12 place-items-center rounded-full bg-good-soft text-good"><Icon name="check" size={22} /></span>Nothing is waiting for you.
          </div>
        )}
      </section>
      {others.length > 0 && <section className={box}><h2 className={head}>Waiting for someone else</h2><ApprovalList items={others} /></section>}
      {past.length > 0 && (
        <section className={box}>
          <h2 className={head}>Month and tax requests already decided</h2>
          <div className="overflow-x-auto">
            <table className="table">
              <thead><tr><th>Request</th><th>Reason</th><th>Asked by</th><th>Outcome</th><th>Decided by</th><th>Note</th></tr></thead>
              <tbody>
                {past.map((x) => (
                  <tr key={x.r.id}>
                    <td>{KIND_LABEL[x.r.kind]}: {x.period}{x.r.jurisdiction ? ` (${x.r.jurisdiction})` : ""}</td><td className="max-w-[320px] text-muted">{x.r.reason}</td><td>{x.requester}</td>
                    <td><Status value={x.r.status} /></td><td>{x.decider ?? "—"} <span className="text-muted">{fmtDate(x.r.decidedAt)}</span></td><td className="text-muted">{x.r.decisionNote ?? ""}</td>
                  </tr>))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
