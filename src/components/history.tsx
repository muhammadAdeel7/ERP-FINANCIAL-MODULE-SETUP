/** "History" on a document: every logged change to this record, newest first, with the fields that changed. */
import { and, desc, eq } from "drizzle-orm";
import { auditLog, users } from "@/db/schema";
import type { Ctx } from "@/domain/core/context";
import { Card } from "./ui";

export const ACTION: Record<string, string> = {
  create: "Created", update: "Edited", post: "Posted", cancel: "Cancelled", discard: "Draft discarded", approve: "Approved", reject: "Rejected",
  submit: "Submitted", reverse: "Reversed", create_from_ap: "Added from Payables", retire: "Retired", depreciate: "Depreciated",
  sign_in: "Signed in", sign_out: "Signed out", sign_in_failed: "Failed sign-in", close: "Closed", reopen: "Reopened", lock: "Locked",
  unlock: "Unlocked", file: "Filed", request: "Requested", withdraw: "Withdrawn", restore: "Restored", delete: "Deleted", backup: "Backed up",
  mfa_enabled: "Turned on two-factor", mfa_disabled: "Turned off two-factor", mfa_reset_by_admin: "Two-factor reset by admin",
  mfa_recovery_regenerated: "New recovery codes", change_password: "Changed password", create_entry: "Entry created", new_version: "New version",
  pay: "Paid", salary: "Salary set", cancel_payment: "Payment cancelled", pause: "Paused", resume: "Resumed", undo: "Undone", auto_match: "Matched automatically", sign_in_locked: "Account locked after failed sign-ins", sign_in_mfa_failed: "Wrong two-factor code", settlement: "Settled", unreconcile: "Reconciliation undone",
  terminate: "Ended early", transfer: "Budget moved", write_off: "Written off", attach: "File added", remove_file: "File removed",
  password_reset: "Reset password", deposit: "Deposited", import: "Imported", reconcile: "Reconciled", match: "Matched",
  sign: "Signed", bill: "Billed", issue: "Materials used", labour: "Labour added", output: "Goods finished", recognise: "Revenue recognised", apply: "Applied to an invoice", refund: "Refunded", revalue: "Revalued", impair: "Impaired", move: "Moved", reclassify: "Category changed", split: "Split", usage: "Output recorded", respond: "Responded", complete: "Completed",
};
const SKIP = new Set(["id", "companyId", "createdAt", "createdBy", "lines", "validationWarnings", "vendorSnapshot", "buyerSnapshot", "subtotal", "postedAt", "postedBy"]);
const label = (k: string) => k.replace(/([A-Z])/g, " $1").replace(/Id$/, "").replace(/^./, (c) => c.toUpperCase()).trim();
const show = (v: unknown) => (v == null || v === "" ? "blank" : typeof v === "object" ? JSON.stringify(v).slice(0, 60) : String(v).slice(0, 60));

/** Field-level differences between the logged old and new values (top-level fields only). */
export function changes(oldV: unknown, newV: unknown) {
  if (!oldV || !newV || typeof oldV !== "object" || typeof newV !== "object") return [];
  const o = oldV as Record<string, unknown>, n = newV as Record<string, unknown>;
  return Object.keys(n).filter((k) => !SKIP.has(k) && k in o && JSON.stringify(o[k] ?? null) !== JSON.stringify(n[k] ?? null))
    .slice(0, 8).map((k) => ({ field: label(k), from: show(o[k]), to: show(n[k]) }));
}

export async function RecordHistory({ ctx, entity, id }: { ctx: Ctx; entity: string; id: number }) {
  const rows = await ctx.db.select({ a: auditLog, who: users.name }).from(auditLog).leftJoin(users, eq(users.id, auditLog.userId))
    .where(and(eq(auditLog.companyId, ctx.companyId), eq(auditLog.entity, entity), eq(auditLog.entityId, id))).orderBy(desc(auditLog.id)).limit(50);
  return (
    <Card title="History" className="mt-4" actions={<a className="link text-[12.5px]" href={`/audit?entity=${entity}`}>All changes of this type</a>}>
      {rows.length === 0 ? <p className="px-4 py-3 text-[13px] text-muted">No changes recorded yet.</p> : (
        <ol className="divide-y divide-faint">
          {rows.map(({ a, who }) => {
            const diff = changes(a.oldValues, a.newValues);
            return (
              <li key={a.id} className="grid grid-cols-1 gap-1 md:grid-cols-[150px_1fr] md:gap-3 px-4 py-2.5 text-[13px]">
                <time className="text-muted" dateTime={a.at.toISOString()}>
                  {a.at.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Karachi" })}
                </time>
                <div>
                  <p><span className="font-medium">{ACTION[a.action] ?? a.action.replace(/[_:]/g, " ")}</span> by {who ?? "system"}{a.reason ? <span className="text-muted">: {a.reason}</span> : null}</p>
                  {diff.length > 0 && <ul className="mt-1 space-y-0.5 text-[12.5px] text-muted">{diff.map((d) => <li key={d.field}>{d.field}: <s>{d.from}</s> → <span className="text-ink">{d.to}</span></li>)}</ul>}
                </div>
              </li>);
          })}
        </ol>)}
    </Card>
  );
}
