/** Two-factor sign-in, temporary passwords and responsibility-based page access. */
import { describe, it, expect, beforeAll } from "vitest";
import { eq } from "drizzle-orm";
import * as s from "@/db/schema";
import { base32Encode, stepAt, totpAt, verifyTotp } from "@/domain/core/totp";
import { decryptSecret, encryptSecret } from "@/domain/core/secrets";
import { adminResetMfa, confirmTotpEnrollment, disableTotp, mfaStatus, startTotpEnrollment, verifySecondFactor } from "@/domain/security";
import { changeOwnPassword, saveUser } from "@/domain/setup";
import { canOpen, menuFor, RESP_BY_CODE } from "@/lib/responsibilities";
import { setup } from "./helpers";

let t: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => { t = await setup(); });

describe("TOTP (RFC 6238)", () => {
  const secret = base32Encode(Buffer.from("12345678901234567890"));
  it("matches the published test vectors", () => {
    expect(totpAt(secret, stepAt(59_000))).toBe("287082");
    expect(totpAt(secret, stepAt(1111111109_000))).toBe("081804");
    expect(totpAt(secret, stepAt(2000000000_000))).toBe("279037");
  });
  it("accepts one step of clock drift and refuses replays", () => {
    const now = 1_700_000_000_000, step = stepAt(now);
    expect(verifyTotp(secret, totpAt(secret, step - 1), null, now)).toBe(step - 1);
    expect(verifyTotp(secret, totpAt(secret, step - 2), null, now)).toBeNull();
    expect(verifyTotp(secret, totpAt(secret, step), step, now)).toBeNull();
    expect(verifyTotp(secret, "12345", null, now)).toBeNull();
  });
  it("encrypts secrets at rest", () => {
    const enc = encryptSecret("JBSWY3DPEHPK3PXP");
    expect(enc).not.toContain("JBSWY3DP");
    expect(decryptSecret(enc)).toBe("JBSWY3DPEHPK3PXP");
  });
});

describe("two-factor enrolment and sign-in", () => {
  let secret = "";
  let recovery: string[] = [];
  it("enrols with a code from the app and issues 10 recovery codes", async () => {
    ({ secret } = await startTotpEnrollment(t.accountant));
    await expect(confirmTotpEnrollment(t.accountant, "000000")).rejects.toThrow(/not right/);
    recovery = await confirmTotpEnrollment(t.accountant, totpAt(secret, stepAt(Date.now())));
    expect(recovery).toHaveLength(10);
    const st = await mfaStatus(t.accountant);
    expect(st.enabled && st.recoveryLeft === 10).toBe(true);
    const [u] = await t.db.select().from(s.users).where(eq(s.users.id, t.accountant.userId));
    expect(u.totpSecret).not.toContain(secret);
  });
  it("the second step takes a new code once, and each recovery code once", async () => {
    const uid = t.accountant.userId;
    const next = totpAt(secret, stepAt(Date.now()) + 1);
    expect(await verifySecondFactor(t.db, uid, next)).toBe("totp");
    expect(await verifySecondFactor(t.db, uid, next)).toBeNull(); // replay
    expect(await verifySecondFactor(t.db, uid, recovery[0].toLowerCase())).toBe("recovery");
    expect(await verifySecondFactor(t.db, uid, recovery[0])).toBeNull();
    expect((await mfaStatus(t.accountant)).recoveryLeft).toBe(9);
  });
  it("cannot be turned off when required; an administrator can reset it", async () => {
    await t.db.update(s.users).set({ mfaRequired: true }).where(eq(s.users.id, t.accountant.userId));
    await expect(disableTotp(t.accountant, "x", "000000")).rejects.toThrow(/requires two-factor/);
    await expect(adminResetMfa(t.accountant, t.accountant.userId)).rejects.toThrow(/not allowed/);
    await adminResetMfa(t.admin, t.accountant.userId);
    expect((await mfaStatus(t.accountant)).enabled).toBe(false);
  });
});

describe("users created by an administrator", () => {
  it("get a temporary password they must replace, and the 2FA policy", async () => {
    const id = await saveUser(t.admin, { name: "Sara Payables", email: "sara@example.com", role: "accountant", responsibilities: ["AP_MGR"], newPassword: "Temp-password-42", mfaRequired: true });
    const [u] = await t.db.select().from(s.users).where(eq(s.users.id, id!));
    expect(u.mustChangePassword && u.mfaRequired).toBe(true);
    const sara = { ...t.accountant, userId: id! };
    await changeOwnPassword(sara, "Temp-password-42", "Sara-own-pass-77", "Sara-own-pass-77");
    const [after] = await t.db.select().from(s.users).where(eq(s.users.id, id!));
    expect(after.mustChangePassword).toBe(false);
  });
});

describe("responsibility-based access", () => {
  it("opens only pages in the user's responsibilities", () => {
    const ap = ["AP_MGR"];
    expect(canOpen("/ap/bills", ap)).toBe(true);
    expect(canOpen("/ap/bills/12", ap)).toBe(true);
    expect(canOpen("/ap/payments/new", ap)).toBe(true);
    expect(canOpen("/ar/invoices", ap)).toBe(false);
    expect(canOpen("/gl/journals/new", ap)).toBe(false);
    expect(canOpen("/fa/assets", ap)).toBe(false);
    expect(canOpen("/", ap) && canOpen("/account/security", ap)).toBe(true);
  });
  it("dashboards and exports follow the screens they summarise", () => {
    expect(canOpen("/dashboards", ["AP_MGR"], "accountant")).toBe(false);
    expect(canOpen("/dashboards/working-capital", ["AP_MGR"], "accountant")).toBe(true);
    expect(canOpen("/dashboards/assets", ["FA_MGR"], "accountant")).toBe(true);
    expect(canOpen("/export/trial-balance", ["AR_MGR"])).toBe(false);
    expect(canOpen("/export/trial-balance", ["GL_SUPER"])).toBe(true);
    expect(canOpen("/export/sales-register", ["TAX_MGR"])).toBe(true);
  });
  it("user administration is for administrators only, even inside the GL Super User", () => {
    expect(canOpen("/setup/users", ["GL_SUPER"], "accountant")).toBe(false);
    expect(canOpen("/setup/users/new", ["GL_SUPER"], "accountant")).toBe(false);
    expect(canOpen("/setup/users/3", ["GL_SUPER"], "admin")).toBe(true);
    expect(canOpen("/setup/departments", ["GL_SUPER"], "accountant")).toBe(true);
    const menu = menuFor(RESP_BY_CODE.get("GL_SUPER")!, "accountant");
    expect(menu.setup.some((g) => g.title === "Security")).toBe(false);
  });
});
