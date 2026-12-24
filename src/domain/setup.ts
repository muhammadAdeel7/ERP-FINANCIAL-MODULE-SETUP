/** Setup functions: departments, locations, users and their responsibilities, passwords. */
import { and, eq, ne, sql } from "drizzle-orm";
import { departments, locations, sessions, userResponsibilities, users } from "@/db/schema";
import type { Ctx } from "./core/context";
import { assert, translateDbError } from "./core/errors";
import { audit } from "./core/audit";
import { requirePermission } from "./core/permissions";
import { hashPassword, passwordProblem, verifyPassword } from "./core/passwords";
import { RESP_BY_CODE } from "@/lib/responsibilities";

export async function saveDepartment(ctx: Ctx, input: { id?: number; code: string; name: string; isActive?: boolean }) {
  requirePermission(ctx, "setup.manage");
  const code = input.code.trim().toUpperCase();
  assert(/^[A-Z0-9]{2,10}$/.test(code), "Code: 2–10 letters or digits.");
  assert(input.name.trim(), "Enter a name.");
  const values = { companyId: ctx.companyId, code, name: input.name.trim(), isActive: input.isActive ?? true };
  try {
    return await ctx.db.transaction(async (tx) => {
      if (input.id) {
        await tx.update(departments).set(values).where(and(eq(departments.id, input.id), eq(departments.companyId, ctx.companyId)));
        await audit(tx, ctx, { entity: "department", entityId: input.id, action: "update", newValues: values });
        return input.id;
      }
      const [d] = await tx.insert(departments).values(values).returning();
      await audit(tx, ctx, { entity: "department", entityId: d.id, action: "create", newValues: values });
      return d.id;
    });
  } catch (e) { translateDbError(e); }
}

export type LocationInput = { id?: number; code: string; name: string; province: (typeof locations.$inferInsert)["province"]; isActive?: boolean };
export async function saveLocation(ctx: Ctx, input: LocationInput) {
  requirePermission(ctx, "setup.manage");
  const code = input.code.trim().toUpperCase();
  assert(/^[A-Z0-9]{2,10}$/.test(code), "Code: 2–10 letters or digits.");
  assert(input.name.trim() && input.province, "Enter a name and province.");
  const values = { companyId: ctx.companyId, code, name: input.name.trim(), province: input.province, isActive: input.isActive ?? true };
  try {
    return await ctx.db.transaction(async (tx) => {
      if (input.id) {
        await tx.update(locations).set(values).where(and(eq(locations.id, input.id), eq(locations.companyId, ctx.companyId)));
        await audit(tx, ctx, { entity: "location", entityId: input.id, action: "update", newValues: values });
        return input.id;
      }
      const [l] = await tx.insert(locations).values(values).returning();
      await audit(tx, ctx, { entity: "location", entityId: l.id, action: "create", newValues: values });
      return l.id;
    });
  } catch (e) { translateDbError(e); }
}

export type UserInput = {
  id?: number; name: string; email: string; role: (typeof users.$inferInsert)["role"]; isActive?: boolean;
  responsibilities: string[]; newPassword?: string; mfaRequired?: boolean;
};
/** Create or update a user, their responsibilities and (optionally) a temporary password. Admin only. */
export async function saveUser(ctx: Ctx, input: UserInput) {
  requirePermission(ctx, "users.manage");
  const email = input.email.trim().toLowerCase();
  assert(input.name.trim(), "Enter a name.");
  assert(/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email), "Enter a valid email address.");
  for (const r of input.responsibilities) assert(RESP_BY_CODE.has(r), `Unknown responsibility ${r}.`);
  assert(input.responsibilities.length > 0, "Assign at least one responsibility.");
  if (!input.id) assert(input.newPassword, "Set a temporary password for the new user.");
  if (input.newPassword) { const p = passwordProblem(input.newPassword); assert(!p, p ?? ""); }
  if (input.id === ctx.userId) {
    assert(input.isActive !== false, "You cannot deactivate your own account.");
    assert(input.role === "admin", "You cannot remove your own administrator role.");
  }
  const passwordHash = input.newPassword ? await hashPassword(input.newPassword) : undefined;
  try {
    return await ctx.db.transaction(async (tx) => {
      const [dupe] = await tx.select({ id: users.id }).from(users).where(and(eq(sql`lower(${users.email})`, email), input.id ? ne(users.id, input.id) : undefined));
      assert(!dupe, "Another user already has that email.");
      // A password set by an administrator is temporary: the user chooses their own at next sign-in.
      const values = { companyId: ctx.companyId, name: input.name.trim(), email, role: input.role, isActive: input.isActive ?? true,
        ...(input.mfaRequired !== undefined ? { mfaRequired: input.mfaRequired } : {}),
        ...(passwordHash ? { passwordHash, failedAttempts: 0, lockedUntil: null, mustChangePassword: input.id !== ctx.userId } : {}) };
      let id = input.id;
      if (id) {
        const [old] = await tx.select().from(users).where(and(eq(users.id, id), eq(users.companyId, ctx.companyId)));
        assert(old, "User not found.");
        await tx.update(users).set(values).where(eq(users.id, id));
        if (passwordHash || values.isActive === false) await tx.delete(sessions).where(eq(sessions.userId, id)); // force sign-in again
        await audit(tx, ctx, { entity: "user", entityId: id, action: "update",
          oldValues: { name: old.name, email: old.email, role: old.role, isActive: old.isActive },
          newValues: { name: values.name, email, role: values.role, isActive: values.isActive, mfaRequired: input.mfaRequired, passwordReset: !!passwordHash, responsibilities: input.responsibilities } });
      } else {
        const [u] = await tx.insert(users).values(values).returning();
        id = u.id;
        await audit(tx, ctx, { entity: "user", entityId: id, action: "create", newValues: { name: values.name, email, role: values.role, mfaRequired: input.mfaRequired ?? false, responsibilities: input.responsibilities } });
      }
      await tx.delete(userResponsibilities).where(eq(userResponsibilities.userId, id));
      await tx.insert(userResponsibilities).values(input.responsibilities.map((code) => ({ userId: id!, code })));
      return id;
    });
  } catch (e) { translateDbError(e); }
}

export async function changeOwnPassword(ctx: Ctx, current: string, next: string, confirm: string) {
  const [u] = await ctx.db.select().from(users).where(eq(users.id, ctx.userId));
  assert(await verifyPassword(current, u.passwordHash), "Your current password is not correct.");
  assert(next === confirm, "The new passwords do not match.");
  assert(next !== current, "Choose a password you have not just used.");
  const p = passwordProblem(next); assert(!p, p ?? "");
  const hash = await hashPassword(next);
  await ctx.db.transaction(async (tx) => {
    await tx.update(users).set({ passwordHash: hash, mustChangePassword: false }).where(eq(users.id, ctx.userId));
    await audit(tx, ctx, { entity: "user", entityId: ctx.userId, action: "change_password" });
  });
}
