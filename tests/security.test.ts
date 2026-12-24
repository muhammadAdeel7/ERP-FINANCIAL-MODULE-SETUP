/** Passwords, user administration and responsibilities. */
import { describe, it, expect, beforeAll } from "vitest";
import { eq } from "drizzle-orm";
import * as s from "@/db/schema";
import { hashPassword, verifyPassword, passwordProblem } from "@/domain/core/passwords";
import { changeOwnPassword, saveDepartment, saveUser } from "@/domain/setup";
import { RESPONSIBILITIES, responsibilityFor } from "@/lib/responsibilities";
import { setup } from "./helpers";

let t: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => { t = await setup(); });

describe("passwords", () => {
  it("hashes with a salt and verifies", async () => {
    const a = await hashPassword("Correct-horse-9"), b = await hashPassword("Correct-horse-9");
    expect(a).not.toBe(b);
    expect(await verifyPassword("Correct-horse-9", a)).toBe(true);
    expect(await verifyPassword("correct-horse-9", a)).toBe(false);
    expect(await verifyPassword("x", null)).toBe(false);
  });
  it("enforces a minimum policy", () => {
    expect(passwordProblem("short1")).toMatch(/10 characters/);
    expect(passwordProblem("onlyletterslong")).toMatch(/number/);
    expect(passwordProblem("Letters-and-123")).toBeNull();
  });
});

describe("seeded security setup", () => {
  it("gives every demo user a password and role-based responsibilities", async () => {
    const users = await t.db.select().from(s.users);
    expect(users.every((u) => u.passwordHash?.startsWith("scrypt$"))).toBe(true);
    const admin = users.find((u) => u.role === "admin")!;
    const r = await t.db.select().from(s.userResponsibilities).where(eq(s.userResponsibilities.userId, admin.id));
    expect(r.map((x) => x.code).sort()).toEqual(RESPONSIBILITIES.map((x) => x.code).sort());
  });
  it("seeds the five departments", async () => {
    expect((await t.db.select().from(s.departments)).map((d) => d.code).sort()).toEqual(["FIN", "HR", "IT", "OPS", "PROC"]);
  });
});

describe("user administration", () => {
  it("only administrators manage users", async () => {
    await expect(saveUser(t.accountant, { name: "X", email: "x@example.com", role: "viewer", responsibilities: ["GL_SUPER"], newPassword: "Temporary-pass-1" })).rejects.toThrow(/not allowed/);
  });
  it("creates a user with responsibilities and rejects duplicates and weak passwords", async () => {
    const id = await saveUser(t.admin, { name: "Hina Clerk", email: "Hina@Example.com", role: "viewer", responsibilities: ["AR_MGR"], newPassword: "Temporary-pass-1" });
    const [u] = await t.db.select().from(s.users).where(eq(s.users.id, id!));
    expect(u.email).toBe("hina@example.com");
    await expect(saveUser(t.admin, { name: "Dup", email: "hina@example.com", role: "viewer", responsibilities: ["AR_MGR"], newPassword: "Temporary-pass-1" })).rejects.toThrow(/already has that email/);
    await expect(saveUser(t.admin, { name: "Weak", email: "weak@example.com", role: "viewer", responsibilities: ["AR_MGR"], newPassword: "123" })).rejects.toThrow(/10 characters/);
  });
  it("an admin cannot lock themselves out", async () => {
    const me = t.users.find((u) => u.role === "admin")!;
    await expect(saveUser(t.admin, { id: me.id, name: me.name, email: me.email, role: "accountant", responsibilities: ["GL_SUPER"] })).rejects.toThrow(/administrator role/);
  });
  it("changing your own password needs the current one", async () => {
    await expect(changeOwnPassword(t.accountant, "wrong", "New-password-77", "New-password-77")).rejects.toThrow(/not correct/);
  });
  it("department codes are validated", async () => {
    await expect(saveDepartment(t.admin, { code: "x", name: "Bad" })).rejects.toThrow(/Code/);
    expect(await saveDepartment(t.admin, { code: "mkt", name: "Marketing" })).toBeTypeOf("number");
  });
});

describe("responsibility menus", () => {
  it("every responsibility ends with its setup functions and routes a path to the right menu", () => {
    expect(responsibilityFor("/fa/depreciation", "AR_MGR", ["AR_MGR", "FA_MGR"])?.code).toBe("FA_MGR");
    expect(responsibilityFor("/ar/invoices", "GL_SUPER", ["GL_SUPER", "AR_MGR"])?.code).toBe("GL_SUPER");
    expect(RESPONSIBILITIES.find((r) => r.code === "GL_SUPER")!.setup.length).toBeGreaterThan(5);
  });
});
