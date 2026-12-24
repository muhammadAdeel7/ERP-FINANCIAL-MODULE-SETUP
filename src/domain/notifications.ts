/** Messages to one person, shown under the bell in the header. */
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { notifications, users } from "@/db/schema";
import type { Tx } from "@/db/client";
import type { Ctx } from "./core/context";

/** Tell the person who sent something for approval that it was declined, and why. Runs in the decision's own transaction. */
export async function notifyDeclined(tx: Tx, ctx: Ctx, n: { to: number; what: string; reason?: string | null; href: string }) {
  if (n.to === ctx.userId) return;
  await tx.insert(notifications).values({ companyId: ctx.companyId, userId: n.to, title: `${n.what} was declined`, body: n.reason?.trim() || null, href: n.href, createdBy: ctx.userId });
}

const own = (ctx: Ctx) => and(eq(notifications.companyId, ctx.companyId), eq(notifications.userId, ctx.userId));

export type Note = { id: number; title: string; body: string | null; href: string; from: string; at: string; read: boolean };
/** The newest messages for this person, and how many are unread. */
export async function myNotifications(ctx: Ctx): Promise<{ unread: number; items: Note[] }> {
  const [rows, [n]] = await Promise.all([
    ctx.db.select({ n: notifications, from: users.name }).from(notifications).innerJoin(users, eq(users.id, notifications.createdBy)).where(own(ctx)).orderBy(desc(notifications.id)).limit(20),
    ctx.db.select({ v: sql<number>`count(*)::int` }).from(notifications).where(and(own(ctx), isNull(notifications.readAt))),
  ]);
  return { unread: n.v, items: rows.map(({ n: x, from }) => ({ id: x.id, title: x.title, body: x.body, href: x.href, from, at: x.createdAt.toISOString(), read: !!x.readAt })) };
}

/** Mark one message, or all of them, as read. Only ever this person's own. */
export async function markRead(ctx: Ctx, id?: number) {
  await ctx.db.update(notifications).set({ readAt: new Date() }).where(and(own(ctx), isNull(notifications.readAt), id === undefined ? undefined : eq(notifications.id, id)));
}
