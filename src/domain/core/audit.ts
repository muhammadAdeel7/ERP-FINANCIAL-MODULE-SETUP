import { auditLog } from "@/db/schema";
import type { Tx } from "@/db/client";
import type { Ctx } from "./context";

/** Append an audit record (old/new values) inside the caller's transaction. */
export async function audit(
  tx: Tx, ctx: Pick<Ctx, "companyId" | "userId">,
  entry: { entity: string; entityId?: number | null; action: string; oldValues?: unknown; newValues?: unknown; reason?: string | null },
) {
  await tx.insert(auditLog).values({
    companyId: ctx.companyId,
    userId: ctx.userId,
    entity: entry.entity,
    entityId: entry.entityId ?? null,
    action: entry.action,
    oldValues: (entry.oldValues ?? null) as never,
    newValues: (entry.newValues ?? null) as never,
    reason: entry.reason ?? null,
  });
}
