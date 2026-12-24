import "server-only";
import { cache } from "react";
import { inbox } from "@/domain/approval-inbox";
import { today } from "./lookups";
import { canOpen } from "./responsibilities";
import { getCtx } from "./session";

/** The signed-in person's approvals. Cached, so the counter in the header and the page share one read. */
export const getInbox = cache(async () => {
  const ctx = await getCtx();
  return inbox(ctx, today(), (p) => canOpen(p, ctx.responsibilities, ctx.role));
});
