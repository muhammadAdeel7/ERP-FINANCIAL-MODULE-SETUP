"use server";
/** Decisions made in the Approvals inbox. The service checks the person's rights and responsibilities. */
import { run } from "@/lib/run-action";
import { canOpen } from "@/lib/responsibilities";
import { decide, type InboxKind } from "@/domain/approval-inbox";

export async function decideAction(kind: InboxKind, id: number, approve: boolean, note: string) {
  return run((c) => decide(c, kind, id, approve === true, String(note ?? "").slice(0, 1000), (p) => canOpen(p, c.responsibilities, c.role)));
}
