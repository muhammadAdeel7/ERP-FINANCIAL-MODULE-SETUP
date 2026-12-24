/**
 * Two-factor sign-in (authenticator app + one-time recovery codes) and the administrator's
 * security actions on other users.
 */
import { createHash, randomBytes } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { mfaRecoveryCodes, sessions, users } from "@/db/schema";
import type { Ctx } from "./core/context";
import { assert } from "./core/errors";
import { audit } from "./core/audit";
import { requirePermission } from "./core/permissions";
import { verifyPassword } from "./core/passwords";
import { decryptSecret, encryptSecret } from "./core/secrets";
import { generateTotpSecret, otpauthUri, verifyTotp } from "./core/totp";

export const ISSUER = "asani.io Financials";
const RECOVERY_CODES = 10;

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const normaliseRecovery = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

async function me(ctx: Ctx) {
  const [u] = await ctx.db.select().from(users).where(eq(users.id, ctx.userId));
  assert(u, "User not found.");
  return u;
}

/** Status for the Security page. */
export async function mfaStatus(ctx: Ctx) {
  const u = await me(ctx);
  const codes = await ctx.db.select().from(mfaRecoveryCodes).where(eq(mfaRecoveryCodes.userId, u.id));
  return {
    enabled: !!u.totpEnabledAt, enabledAt: u.totpEnabledAt, required: u.mfaRequired,
    pending: !u.totpEnabledAt && !!u.totpPendingSecret,
    recoveryLeft: codes.filter((c) => !c.usedAt).length,
  };
}

/** Step 1: a new secret to scan. Replaces any unconfirmed one. */
export async function startTotpEnrollment(ctx: Ctx) {
  const u = await me(ctx);
  assert(!u.totpEnabledAt, "Two-factor sign-in is already on. Turn it off first to move to a new device.");
  const secret = generateTotpSecret();
  await ctx.db.update(users).set({ totpPendingSecret: encryptSecret(secret) }).where(eq(users.id, u.id));
  return { secret, uri: otpauthUri(ISSUER, u.email, secret) };
}

/** The pending secret again (for re-rendering the QR code), or null. */
export async function pendingEnrollment(ctx: Ctx) {
  const u = await me(ctx);
  if (u.totpEnabledAt || !u.totpPendingSecret) return null;
  const secret = decryptSecret(u.totpPendingSecret);
  return { secret, uri: otpauthUri(ISSUER, u.email, secret) };
}

async function issueRecoveryCodes(tx: Tx, userId: number) {
  const codes = Array.from({ length: RECOVERY_CODES }, () => {
    const raw = randomBytes(5).toString("hex").toUpperCase(); // 10 hex characters
    return `${raw.slice(0, 5)}-${raw.slice(5)}`;
  });
  await tx.delete(mfaRecoveryCodes).where(eq(mfaRecoveryCodes.userId, userId));
  await tx.insert(mfaRecoveryCodes).values(codes.map((c) => ({ userId, codeHash: sha(normaliseRecovery(c)) })));
  return codes;
}

/** Step 2: confirm with a code from the app. Turns 2FA on and returns the recovery codes (shown once). */
export async function confirmTotpEnrollment(ctx: Ctx, code: string) {
  const u = await me(ctx);
  assert(!u.totpEnabledAt, "Two-factor sign-in is already on.");
  assert(u.totpPendingSecret, "Start the setup first.");
  const secret = decryptSecret(u.totpPendingSecret);
  const step = verifyTotp(secret, code, null);
  assert(step != null, "That code is not right. Check the time on your phone is set automatically and try the newest code.");
  return ctx.db.transaction(async (tx) => {
    await tx.update(users).set({ totpSecret: u.totpPendingSecret, totpPendingSecret: null, totpEnabledAt: new Date(), totpLastStep: step }).where(eq(users.id, u.id));
    const codes = await issueRecoveryCodes(tx, u.id);
    await audit(tx, ctx, { entity: "user", entityId: u.id, action: "mfa_enabled" });
    return codes;
  });
}

/** New recovery codes (the old ones stop working). Needs a current authenticator code. */
export async function regenerateRecoveryCodes(ctx: Ctx, code: string) {
  const u = await me(ctx);
  assert(u.totpEnabledAt && u.totpSecret, "Two-factor sign-in is not on.");
  const step = verifyTotp(decryptSecret(u.totpSecret), code, u.totpLastStep);
  assert(step != null, "That code is not right.");
  return ctx.db.transaction(async (tx) => {
    await tx.update(users).set({ totpLastStep: step }).where(eq(users.id, u.id));
    const codes = await issueRecoveryCodes(tx, u.id);
    await audit(tx, ctx, { entity: "user", entityId: u.id, action: "mfa_recovery_regenerated" });
    return codes;
  });
}

/** Turn 2FA off: needs the password and a current code, and is refused when an administrator requires it. */
export async function disableTotp(ctx: Ctx, password: string, code: string) {
  const u = await me(ctx);
  assert(u.totpEnabledAt && u.totpSecret, "Two-factor sign-in is not on.");
  assert(!u.mfaRequired, "Your administrator requires two-factor sign-in for your account, so it cannot be turned off.");
  assert(await verifyPassword(password, u.passwordHash), "Your password is not correct.");
  assert(verifyTotp(decryptSecret(u.totpSecret), code, u.totpLastStep) != null, "That code is not right.");
  await ctx.db.transaction(async (tx) => {
    await tx.update(users).set({ totpSecret: null, totpPendingSecret: null, totpEnabledAt: null, totpLastStep: null }).where(eq(users.id, u.id));
    await tx.delete(mfaRecoveryCodes).where(eq(mfaRecoveryCodes.userId, u.id));
    await audit(tx, ctx, { entity: "user", entityId: u.id, action: "mfa_disabled" });
  });
}

/**
 * Second step of sign-in: an authenticator code or an unused recovery code.
 * Records the step (no replay) or marks the recovery code used.
 */
export async function verifySecondFactor(db: Tx, userId: number, input: string): Promise<"totp" | "recovery" | null> {
  const [u] = await db.select().from(users).where(eq(users.id, userId));
  if (!u?.totpSecret || !u.totpEnabledAt) return null;
  const step = verifyTotp(decryptSecret(u.totpSecret), input, u.totpLastStep);
  if (step != null) {
    await db.update(users).set({ totpLastStep: step }).where(eq(users.id, u.id));
    return "totp";
  }
  const norm = normaliseRecovery(input);
  if (norm.length !== 10) return null;
  const [hit] = await db.select().from(mfaRecoveryCodes)
    .where(and(eq(mfaRecoveryCodes.userId, u.id), eq(mfaRecoveryCodes.codeHash, sha(norm)), isNull(mfaRecoveryCodes.usedAt)));
  if (!hit) return null;
  const used = await db.update(mfaRecoveryCodes).set({ usedAt: new Date() })
    .where(and(eq(mfaRecoveryCodes.id, hit.id), isNull(mfaRecoveryCodes.usedAt))).returning();
  return used.length ? "recovery" : null;
}

/** Administrator: clear a user's 2FA (lost phone). They set it up again at next sign-in if it is required. */
export async function adminResetMfa(ctx: Ctx, userId: number) {
  requirePermission(ctx, "users.manage");
  const [u] = await ctx.db.select().from(users).where(and(eq(users.id, userId), eq(users.companyId, ctx.companyId)));
  assert(u, "User not found.");
  await ctx.db.transaction(async (tx) => {
    await tx.update(users).set({ totpSecret: null, totpPendingSecret: null, totpEnabledAt: null, totpLastStep: null }).where(eq(users.id, u.id));
    await tx.delete(mfaRecoveryCodes).where(eq(mfaRecoveryCodes.userId, u.id));
    await tx.delete(sessions).where(eq(sessions.userId, u.id));
    await audit(tx, ctx, { entity: "user", entityId: u.id, action: "mfa_reset_by_admin" });
  });
}

/** Administrator: unlock an account locked by failed sign-ins. */
export async function adminUnlockUser(ctx: Ctx, userId: number) {
  requirePermission(ctx, "users.manage");
  await ctx.db.transaction(async (tx) => {
    const r = await tx.update(users).set({ failedAttempts: 0, lockedUntil: null })
      .where(and(eq(users.id, userId), eq(users.companyId, ctx.companyId))).returning({ id: users.id });
    assert(r.length, "User not found.");
    await audit(tx, ctx, { entity: "user", entityId: userId, action: "unlock" });
  });
}
