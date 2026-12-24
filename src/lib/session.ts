import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { forbidden, redirect } from "next/navigation";
import { DomainError } from "@/domain/core/errors";
import { createHash, randomBytes } from "node:crypto";
import { and, asc, eq, gt, lt } from "drizzle-orm";
import { getDb } from "@/db/client";
import { companies, loginChallenges, sessions, userResponsibilities, users } from "@/db/schema";
import { canOpen } from "@/lib/responsibilities";
import { seedCompany } from "@/db/seed";
import type { Ctx } from "@/domain/core/context";

export const SESSION_COOKIE = "erp_session";
export const MFA_COOKIE = "erp_mfa";
const MFA_MINUTES = 5;
export const RESP_COOKIE = "erp_resp";
const SESSION_HOURS = 8;

const g = globalThis as unknown as { __erpSeeded?: Promise<void> };

/** First run on an empty embedded database: load the starter company so the app is usable at once. */
export async function ensureSeeded() {
  g.__erpSeeded ??= (async () => {
    const db = await getDb();
    const existing = await db.select({ id: companies.id }).from(companies).limit(1);
    if (!existing.length && !process.env.DATABASE_URL) await seedCompany(db, { demo: true });
  })();
  return g.__erpSeeded;
}

const tokenId = (token: string) => createHash("sha256").update(token).digest("hex");

export async function createSession(userId: number) {
  const db = await getDb();
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_HOURS * 3600_000);
  const ua = (await headers()).get("user-agent")?.slice(0, 300) ?? null;
  await db.delete(sessions).where(lt(sessions.expiresAt, new Date()));
  await db.insert(sessions).values({ id: tokenId(token), userId, expiresAt, userAgent: ua });
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", expires: expiresAt,
  });
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await (await getDb()).delete(sessions).where(eq(sessions.id, tokenId(token)));
  jar.delete(SESSION_COOKIE);
}

/** Password accepted; remember the user for the second step (5 minutes). */
export async function createLoginChallenge(userId: number) {
  const db = await getDb();
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + MFA_MINUTES * 60_000);
  await db.delete(loginChallenges).where(lt(loginChallenges.expiresAt, new Date()));
  await db.delete(loginChallenges).where(eq(loginChallenges.userId, userId));
  await db.insert(loginChallenges).values({ id: tokenId(token), userId, expiresAt });
  (await cookies()).set(MFA_COOKIE, token, {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/login", expires: expiresAt,
  });
}

/** The pending second-step sign-in, or null. */
export async function getLoginChallenge() {
  const token = (await cookies()).get(MFA_COOKIE)?.value;
  if (!token) return null;
  const db = await getDb();
  const [row] = await db.select({ c: loginChallenges, user: users }).from(loginChallenges).innerJoin(users, eq(users.id, loginChallenges.userId))
    .where(and(eq(loginChallenges.id, tokenId(token)), gt(loginChallenges.expiresAt, new Date())));
  return row && row.user.isActive ? row : null;
}

export async function clearLoginChallenge() {
  const jar = await cookies();
  const token = jar.get(MFA_COOKIE)?.value;
  if (token) await (await getDb()).delete(loginChallenges).where(eq(loginChallenges.id, tokenId(token)));
  jar.delete({ name: MFA_COOKIE, path: "/login" });
}

/** The signed-in user, or null. Cached per request. */
export const getSessionUser = cache(async () => {
  await ensureSeeded();
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const db = await getDb();
  const [row] = await db.select({ user: users }).from(sessions).innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.id, tokenId(token)), gt(sessions.expiresAt, new Date())));
  if (!row || !row.user.isActive) return null;
  return row.user;
});

/** Account setup a user must finish before using the system, if any. */
export function pendingSetup(user: typeof users.$inferSelect): "password" | "mfa" | null {
  if (user.mustChangePassword) return "password";
  if (user.mfaRequired && !user.totpEnabledAt) return "mfa";
  return null;
}

/**
 * The acting user and company, for every page and action. Redirects to sign-in when there is no
 * valid session. While account setup is outstanding, or when the page is not in any of the user's
 * responsibilities, pages render the forbidden screen in place (app/forbidden.tsx) and actions are
 * refused. `mode: "setup"` is for the few actions that complete account setup.
 */
export const getCtx = cache(async (mode: "page" | "setup" = "page"): Promise<Ctx & { user: typeof users.$inferSelect; company: typeof companies.$inferSelect; responsibilities: string[] }> => {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const db = await getDb();
  const [company] = await db.select().from(companies).where(eq(companies.id, user.companyId));
  const resps = await db.select({ code: userResponsibilities.code }).from(userResponsibilities)
    .where(eq(userResponsibilities.userId, user.id)).orderBy(asc(userResponsibilities.id));
  const responsibilities = resps.map((r) => r.code);
  if (mode === "page") {
    const h = await headers();
    const path = h.get("x-erp-path");
    const setup = pendingSetup(user);
    const denied = !setup && !!path && !canOpen(path, responsibilities, user.role);
    if (setup || denied) {
      if (h.has("next-action")) throw new DomainError(setup ? "Finish setting up your account first." : "This function is not in your responsibilities.", "forbidden");
      forbidden();
    }
  }
  return { db, companyId: company.id, userId: user.id, role: user.role, user, company, responsibilities };
});

export async function preferredResponsibility() {
  return (await cookies()).get(RESP_COOKIE)?.value;
}
