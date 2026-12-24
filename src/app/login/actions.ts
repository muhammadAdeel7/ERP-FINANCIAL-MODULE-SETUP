"use server";
import { after } from "next/server";
import { headers } from "next/headers";
import { ensureDailyBackup } from "@/domain/backup";
import { runDueForUser } from "@/domain/gl/recurring";
import { redirect } from "next/navigation";
import { eq, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { users } from "@/db/schema";
import { audit } from "@/domain/core/audit";
import { hashPassword, verifyPassword } from "@/domain/core/passwords";
import { verifySecondFactor } from "@/domain/security";
import { clearLoginChallenge, createLoginChallenge, createSession, ensureSeeded, getLoginChallenge } from "@/lib/session";
import { loginChallenges } from "@/db/schema";

const MAX_ATTEMPTS = 5;
const LOCK_MINUTES = 15;
let dummyHash: Promise<string> | undefined;

/** Where a sign-in attempt came from, for the sign-in history: IP address and browser. */
async function origin() {
  const h = await headers();
  const ip = (h.get("x-forwarded-for") ?? "").split(",")[0].trim() || h.get("x-real-ip") || "local";
  const ua = h.get("user-agent") ?? "";
  const browser = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Other";
  const os = /Windows/.test(ua) ? "Windows" : /Mac OS X/.test(ua) ? (/(iPhone|iPad)/.test(ua) ? "iOS" : "macOS") : /Android/.test(ua) ? "Android" : /Linux/.test(ua) ? "Linux" : "";
  return { ip, device: [browser, os].filter(Boolean).join(" on ") };
}

export type SignInState = { error?: string; email?: string };

export async function signIn(_prev: SignInState, form: FormData): Promise<SignInState> {
  await ensureSeeded();
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const password = String(form.get("password") ?? "");
  const next = String(form.get("next") ?? "/");
  if (!email || !password) return { error: "Enter your work email and password.", email };

  const db = await getDb();
  const [user] = await db.select().from(users).where(eq(sql`lower(${users.email})`, email));
  if (!user || !user.isActive) {
    await verifyPassword(password, await (dummyHash ??= hashPassword("timing-equaliser"))); // same work either way
    return { error: "Invalid email or password.", email };
  }
  const ctx = { companyId: user.companyId, userId: user.id };
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    return { error: "This account is locked after repeated failed sign-ins. Try again in a few minutes or ask your administrator.", email };
  }
  if (!(await verifyPassword(password, user.passwordHash))) {
    const attempts = user.failedAttempts + 1;
    const lock = attempts >= MAX_ATTEMPTS ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null;
    await db.transaction(async (tx) => {
      await tx.update(users).set({ failedAttempts: lock ? 0 : attempts, lockedUntil: lock }).where(eq(users.id, user.id));
      await audit(tx, ctx, { entity: "user", entityId: user.id, action: lock ? "sign_in_locked" : "sign_in_failed", newValues: await origin() });
    });
    return { error: "Invalid email or password.", email };
  }
  const safeNext = next.startsWith("/") && !next.startsWith("//") ? next : "/";
  if (user.totpEnabledAt) {
    // Password is right; the session starts only after the second factor.
    await createLoginChallenge(user.id);
    redirect(`/login/verify?next=${encodeURIComponent(safeNext)}`);
  }
  await completeSignIn(user.id, user.companyId, "password");
  redirect(safeNext);
}

async function completeSignIn(userId: number, companyId: number, method: string) {
  const db = await getDb();
  const from = await origin();
  await db.transaction(async (tx) => {
    await tx.update(users).set({ failedAttempts: 0, lockedUntil: null, lastLoginAt: new Date() }).where(eq(users.id, userId));
    await audit(tx, { companyId, userId }, { entity: "user", entityId: userId, action: "sign_in", newValues: { method, ...from } });
  });
  await createSession(userId);
  // Safety net: the day's automatic backup, taken after the sign-in response is sent.
  after(() => ensureDailyBackup(db));
  // Recurring journals that have come due are created (and sent for approval) at sign-in.
  after(async () => { const [u] = await db.select().from(users).where(eq(users.id, userId)); if (u) await runDueForUser(db, u); });
}

export type VerifyState = { error?: string };

/** Second step: a 6-digit authenticator code or a recovery code. Five wrong tries end the attempt and count towards lockout. */
export async function verifyCode(_prev: VerifyState, form: FormData): Promise<VerifyState> {
  const challenge = await getLoginChallenge();
  if (!challenge) redirect("/login?expired=1");
  const { c, user } = challenge;
  const code = String(form.get("code") ?? "").trim();
  const next = String(form.get("next") ?? "/");
  const db = await getDb();
  const method = code ? await verifySecondFactor(db, user.id, code) : null;
  const ctx = { companyId: user.companyId, userId: user.id };
  if (!method) {
    const attempts = c.attempts + 1;
    const failedAttempts = user.failedAttempts + 1;
    const lock = failedAttempts >= MAX_ATTEMPTS ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null;
    await db.transaction(async (tx) => {
      await tx.update(loginChallenges).set({ attempts }).where(eq(loginChallenges.id, c.id));
      await tx.update(users).set({ failedAttempts: lock ? 0 : failedAttempts, lockedUntil: lock }).where(eq(users.id, user.id));
      await audit(tx, ctx, { entity: "user", entityId: user.id, action: lock ? "sign_in_locked" : "sign_in_mfa_failed", newValues: await origin() });
    });
    if (lock || attempts >= MAX_ATTEMPTS) { await clearLoginChallenge(); redirect("/login?expired=1"); }
    return { error: "That code is not right. Use the newest code from your authenticator app, or a recovery code." };
  }
  await clearLoginChallenge();
  await completeSignIn(user.id, user.companyId, method === "recovery" ? "password+recovery_code" : "password+totp");
  redirect(next.startsWith("/") && !next.startsWith("//") ? next : "/");
}
