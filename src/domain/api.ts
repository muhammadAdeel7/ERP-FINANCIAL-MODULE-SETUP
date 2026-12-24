/**
 * Access for other systems. A key acts as the administrator who made it, so it can never see or do more than they can,
 * and stops working if their account does. Only a hash of the key is kept. Every call is logged.
 */
import { createHash, randomBytes } from "node:crypto";
import { and, asc, desc, eq, gt, gte, isNull, sql } from "drizzle-orm";
import { accounts, apBills, apiCalls, apiKeys, arInvoices, parties, userResponsibilities, users } from "@/db/schema";
import type { DB } from "@/db/client";
import type { Ctx } from "./core/context";
import { DomainError, assert } from "./core/errors";
import { audit } from "./core/audit";
import { can, requirePermission } from "./core/permissions";
import { isDate } from "./core/dates";
import { inTx } from "./core/tx";
import { trialBalance } from "./reports";
import { receiveEvents } from "./gl/hub";

export const PER_MINUTE = 120, PAGE = 200;
const hash = (k: string) => createHash("sha256").update(k).digest("hex");
export async function createKey(ctx: Ctx, i: { name: string; canWrite: boolean; expiresOn?: string | null }, today: string) {
  requirePermission(ctx, "api.manage"); assert(i.name?.trim(), "Name the system that will use the key."); assert(!i.expiresOn || (isDate(i.expiresOn) && i.expiresOn > today), "The expiry date must be in the future.");
  const key = `asani_${randomBytes(32).toString("base64url")}`; await inTx(ctx, async (tx) => { const [k] = await tx.insert(apiKeys).values({ companyId: ctx.companyId, name: i.name.trim(), keyHash: hash(key), prefix: key.slice(0, 12), canWrite: i.canWrite, expiresOn: i.expiresOn || null, createdBy: ctx.userId }).returning(); await audit(tx, ctx, { entity: "api_key", entityId: k.id, action: "create", newValues: { name: k.name, canWrite: k.canWrite, expiresOn: k.expiresOn } }); }); return key;
}
export async function revokeKey(ctx: Ctx, id: number) { requirePermission(ctx, "api.manage"); await inTx(ctx, async (tx) => { const [k] = await tx.update(apiKeys).set({ revokedAt: new Date() }).where(and(eq(apiKeys.id, id), eq(apiKeys.companyId, ctx.companyId), isNull(apiKeys.revokedAt))).returning(); assert(k, "Key not found."); await audit(tx, ctx, { entity: "api_key", entityId: id, action: "delete", newValues: { name: k.name } }); }); }
export async function listKeys(ctx: Ctx) { requirePermission(ctx, "api.manage"); return ctx.db.select({ id: apiKeys.id, name: apiKeys.name, prefix: apiKeys.prefix, canWrite: apiKeys.canWrite, expiresOn: apiKeys.expiresOn, revokedAt: apiKeys.revokedAt, lastUsedAt: apiKeys.lastUsedAt, by: users.name, calls: sql<number>`(select count(*)::int from api_calls c where c.key_id = ${apiKeys.id})` }).from(apiKeys).leftJoin(users, eq(users.id, apiKeys.createdBy)).where(eq(apiKeys.companyId, ctx.companyId)).orderBy(desc(apiKeys.id)); }
export async function recentCalls(ctx: Ctx) { requirePermission(ctx, "api.manage"); return ctx.db.select({ c: apiCalls, key: apiKeys.name }).from(apiCalls).innerJoin(apiKeys, eq(apiKeys.id, apiCalls.keyId)).where(eq(apiKeys.companyId, ctx.companyId)).orderBy(desc(apiCalls.id)).limit(50); }

const LIST = { accounts: { table: accounts, page: "/gl/accounts" }, parties: { table: parties, page: "/parties" }, invoices: { table: arInvoices, page: "/ar/invoices" }, bills: { table: apBills, page: "/ap/bills" } } as const;
export const RESOURCES = ["accounts", "parties", "invoices", "bills", "trial-balance", "events"] as const;
/** What is given out: named columns only, never whole rows. */
const COLUMNS = {
  accounts: { id: accounts.id, code: accounts.code, name: accounts.name, class: accounts.class, category: accounts.category, active: accounts.isActive }, parties: { id: parties.id, code: parties.code, name: parties.legalName, customer: parties.isCustomer, supplier: parties.isVendor, active: parties.isActive },
  invoices: { id: arInvoices.id, number: arInvoices.number, type: arInvoices.docType, customerId: arInvoices.customerId, date: arInvoices.invoiceDate, due: arInvoices.dueDate, status: arInvoices.status, subtotal: arInvoices.subtotal, tax: arInvoices.taxTotal, total: arInvoices.total, paid: arInvoices.amountPaid }, bills: { id: apBills.id, number: apBills.number, type: apBills.docType, supplierId: apBills.vendorId, supplierInvoice: apBills.supplierInvoiceNo, date: apBills.billDate, due: apBills.dueDate, status: apBills.status, subtotal: apBills.subtotal, tax: apBills.taxTotal, total: apBills.total, paid: apBills.amountPaid },
} as const;
type Reply = { status: number; body: unknown };

/** `mayOpen` is the same access check the screens use. */
export async function handle(db: DB, req: { method: string; resource: string; query: URLSearchParams; authorization: string | null; body: () => Promise<unknown> }, mayOpen: (path: string, responsibilities: string[], role: string) => boolean, now = new Date()): Promise<Reply> {
  const fail = (status: number, error: string): Reply => ({ status, body: { error } }), key = req.authorization?.match(/^Bearer (\S{20,200})$/)?.[1]; if (!key) return fail(401, "Send your key in the header: Authorization: Bearer <key>.");
  const [found] = await db.select({ k: apiKeys, u: users }).from(apiKeys).innerJoin(users, eq(users.id, apiKeys.createdBy)).where(eq(apiKeys.keyHash, hash(key))), today = now.toISOString().slice(0, 10); if (!found || found.k.revokedAt || (found.k.expiresOn && found.k.expiresOn < today) || !found.u.isActive) return fail(401, "This key is not valid.");
  const { k, u } = found, [recent] = await db.select({ n: sql<number>`count(*)::int` }).from(apiCalls).where(and(eq(apiCalls.keyId, k.id), gte(apiCalls.at, new Date(now.getTime() - 60000)))), ctx: Ctx = { db, companyId: k.companyId, userId: u.id, role: u.role };
  const reply = recent.n >= PER_MINUTE ? fail(429, `At most ${PER_MINUTE} calls a minute.`) : await answer(ctx, k, req, (p, r) => mayOpen(p, r, u.role)).catch((e: unknown) => { if (e instanceof DomainError) return fail(400, e.message); throw e; });
  // Refused calls over the limit are not logged, so a runaway program cannot fill the database.
  if (reply.status !== 429) { await db.insert(apiCalls).values({ keyId: k.id, method: req.method.slice(0, 6), path: `/api/v1/${req.resource}`.slice(0, 200), status: reply.status, at: now }); await db.update(apiKeys).set({ lastUsedAt: now }).where(eq(apiKeys.id, k.id)); } return reply;
}
async function answer(ctx: Ctx, k: typeof apiKeys.$inferSelect, req: Parameters<typeof handle>[1], mayOpen: (path: string, responsibilities: string[]) => boolean): Promise<Reply> {
  const resp = (await ctx.db.select({ c: userResponsibilities.code }).from(userResponsibilities).where(eq(userResponsibilities.userId, ctx.userId))).map((r) => r.c), closed: Reply = { status: 403, body: { error: "This key's owner does not have access to that." } }, q = req.query;
  if (req.resource === "events") {
    if (req.method !== "POST") return { status: 405, body: { error: "Send events with POST." } }; if (!k.canWrite) return { status: 403, body: { error: "This key can only read." } }; if (!can(ctx, "hub.manage") || !mayOpen("/gl/hub", resp)) return closed;
    const body = await req.body().catch(() => null) as { events?: unknown } | null; assert(body && Array.isArray(body.events), 'Send JSON like {"events": [{"type": "shop_sale", "reference": "S-1", "date": "2026-07-01", "data": {"total": "1000"}}]}.');
    const events = body.events.map((e: unknown, n) => { const x = (e ?? {}) as Record<string, unknown>; assert(typeof x.type === "string" && typeof x.reference === "string" && typeof x.date === "string" && x.data !== null && typeof x.data === "object" && !Array.isArray(x.data), `Event ${n + 1} needs type, reference, date and data.`); return { type: x.type, reference: x.reference, date: x.date, data: Object.fromEntries(Object.entries(x.data as object).map(([a, v]) => [a, String(v)])) }; }); return { status: 200, body: await receiveEvents(ctx, `api:${k.name}`, events) };
  }
  if (req.method !== "GET") return { status: 405, body: { error: "This can only be read." } };
  if (req.resource === "trial-balance") { if (!mayOpen("/reports/trial-balance", resp)) return closed; const from = q.get("from"), to = q.get("to"); assert(isDate(from) && isDate(to), "Give from and to as YYYY-MM-DD."); const r = await trialBalance(ctx, from, to); return { status: 200, body: { from, to, balanced: r.balanced, data: r.lines.map((l) => ({ code: l.code, name: l.name, class: l.class, opening: l.opening, debit: l.periodDr, credit: l.periodCr, closing: l.closing })) } }; }
  if (!Object.hasOwn(LIST, req.resource)) return { status: 404, body: { error: `Choose one of: ${RESOURCES.join(", ")}.` } };
  const name = req.resource as keyof typeof LIST, { table, page } = LIST[name]; if (!mayOpen(page, resp)) return closed; const after = Number(q.get("after") ?? 0); assert(Number.isInteger(after) && after >= 0, "after must be the last id you received.");
  const rows = await ctx.db.select(COLUMNS[name] as typeof COLUMNS.accounts).from(table as typeof accounts).where(and(eq(table.companyId, ctx.companyId), gt(table.id, after))).orderBy(asc(table.id)).limit(PAGE); return { status: 200, body: { data: rows, next: rows.length === PAGE ? rows.at(-1)!.id : null } };
}
