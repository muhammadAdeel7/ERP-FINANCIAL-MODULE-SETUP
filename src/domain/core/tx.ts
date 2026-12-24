import type { Tx } from "@/db/client";
import type { Ctx } from "./context";
import { translateDbError } from "./errors";

/** Run in one transaction (or inside the caller's), with database rule violations turned into plain messages. */
export async function inTx<T>(ctx: Ctx, fn: (tx: Tx) => Promise<T>): Promise<T> {
  try { return await ctx.db.transaction((tx) => fn(tx)); } catch (e) { return translateDbError(e); }
}
/** The same user acting inside an open transaction, for calling another service from it. */
export const within = (ctx: Ctx, tx: Tx): Ctx => ({ ...ctx, db: tx as Ctx["db"] });
