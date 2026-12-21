import "server-only";
import { cookies } from "next/headers";
import { asc, eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { companies, users } from "@/db/schema";
import { seedCompany } from "@/db/seed";
import type { Ctx } from "@/domain/core/context";

const g = globalThis as unknown as { __erpSeeded?: Promise<void> };

/** First run on an empty embedded database: load the starter company so the app is usable at once. */
async function ensureSeeded() {
  g.__erpSeeded ??= (async () => {
    const db = await getDb();
    const existing = await db.select({ id: companies.id }).from(companies).limit(1);
    if (!existing.length && !process.env.DATABASE_URL) await seedCompany(db, { demo: true });
  })();
  return g.__erpSeeded;
}

/**
 * The acting user. DEVELOPMENT ONLY: the user is chosen with the switcher in the header (cookie).
 * Replace with real authentication (e.g. Auth.js / SSO) before production — see README.
 */
export async function getCtx(): Promise<Ctx & { user: typeof users.$inferSelect; company: typeof companies.$inferSelect }> {
  await ensureSeeded();
  const db = await getDb();
  const all = await db.select().from(users).orderBy(asc(users.id));
  if (!all.length) throw new Error("No users. Run `npm run db:seed`.");
  const jar = await cookies();
  const wanted = Number(jar.get("erp_user")?.value);
  const user = all.find((u) => u.id === wanted) ?? all.find((u) => u.role === "accountant") ?? all[0];
  const [company] = await db.select().from(companies).where(eq(companies.id, user.companyId));
  return { db, companyId: company.id, userId: user.id, role: user.role, user, company };
}

export async function listUsers() {
  const db = await getDb();
  return db.select().from(users).orderBy(asc(users.id));
}
