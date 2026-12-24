/** Files kept with a record. Stored in the database, so they are in every backup. */
import { and, desc, eq } from "drizzle-orm";
import { apBills, arInvoices, attachments, auditEngagements, consRuns, jointVentures, projects, registerRecords, revContracts, workOrders, expenseClaims, fixedAssets, journals, parties, purchaseOrders, schedules, stockDocs, employees, payrollRuns, users } from "@/db/schema";
import type { Ctx } from "./core/context";
import { assert } from "./core/errors";
import { audit } from "./core/audit";
import { registerOf } from "./registers";

/** Which records take files, and the page that decides who may see them. */
export const ATTACHABLE = {
  journal: { table: journals, page: "/gl/journals" }, ap_bill: { table: apBills, page: "/ap/bills" }, ar_invoice: { table: arInvoices, page: "/ar/invoices" }, party: { table: parties, page: "/parties" },
  purchase_order: { table: purchaseOrders, page: "/ap/orders" }, expense_claim: { table: expenseClaims, page: "/ap/expenses" }, schedule: { table: schedules, page: "/gl/schedules" }, stock_doc: { table: stockDocs, page: "/inv/entries" }, employee: { table: employees, page: "/pay/employees" }, payroll_run: { table: payrollRuns, page: "/pay/runs" }, fixed_asset: { table: fixedAssets, page: "/fa/assets" },
  project: { table: projects, page: "/projects" }, joint_venture: { table: jointVentures, page: "/jv" }, group_accounts: { table: consRuns, page: "/group" }, revenue_contract: { table: revContracts, page: "/ar/contracts" }, work_order: { table: workOrders, page: "/mfg/orders" }, audit_engagement: { table: auditEngagements, page: "/audits" }, register_record: { table: registerRecords, page: "/registers" },
} as const;
export type Attachable = keyof typeof ATTACHABLE;
/** The page that decides who may see a record's files. A register entry follows its own register. */
export async function pageOf(ctx: Ctx, entity: string, id: number): Promise<string | null> {
  if (!Object.hasOwn(ATTACHABLE, entity)) return null;
  if (entity !== "register_record") return ATTACHABLE[entity as Attachable].page;
  const register = await registerOf(ctx, id); return register ? `/registers/${register}` : null;
}
export const MAX_FILE = 5 * 1024 * 1024;
const TYPES: Record<string, string> = {
  pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", csv: "text/csv", txt: "text/plain",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};
export const ACCEPT = Object.keys(TYPES).map((x) => `.${x}`).join(",");

export async function addAttachment(ctx: Ctx, entity: string, entityId: number, file: { name: string; bytes: Uint8Array }) {
  assert(ctx.role !== "viewer", "Your role can view files but not add them.");
  assert(entity in ATTACHABLE, "Files cannot be added here.");
  const t = ATTACHABLE[entity as Attachable].table, [rec] = await ctx.db.select({ id: t.id }).from(t).where(and(eq(t.id, entityId), eq(t.companyId, ctx.companyId))); assert(rec, "Record not found.");
  const name = file.name.replace(/[^\p{L}\p{N} ._()-]/gu, "_").slice(-120), mime = TYPES[name.split(".").pop()?.toLowerCase() ?? ""];
  assert(mime, "Choose a PDF, image, Excel, Word, CSV or text file."); assert(file.bytes.length > 0, "That file is empty."); assert(file.bytes.length <= MAX_FILE, "Files can be up to 5 MB.");
  return ctx.db.transaction(async (tx) => {
    const [a] = await tx.insert(attachments).values({ companyId: ctx.companyId, entity, entityId, fileName: name, mimeType: mime, size: file.bytes.length, data: Buffer.from(file.bytes).toString("base64"), uploadedBy: ctx.userId }).returning({ id: attachments.id });
    await audit(tx, ctx, { entity, entityId, action: "attach", newValues: { name } });
    return a.id;
  });
}
export const listAttachments = (ctx: Ctx, entity: Attachable, entityId: number) => ctx.db.select({ id: attachments.id, fileName: attachments.fileName, size: attachments.size, at: attachments.createdAt, by: users.name, uploadedBy: attachments.uploadedBy })
  .from(attachments).innerJoin(users, eq(users.id, attachments.uploadedBy)).where(and(eq(attachments.companyId, ctx.companyId), eq(attachments.entity, entity), eq(attachments.entityId, entityId))).orderBy(desc(attachments.id));
export async function getAttachment(ctx: Ctx, id: number) {
  const [a] = await ctx.db.select().from(attachments).where(and(eq(attachments.id, id), eq(attachments.companyId, ctx.companyId))); return a ?? null;
}
export async function removeAttachment(ctx: Ctx, id: number) {
  const a = await getAttachment(ctx, id); assert(a, "File not found."); assert(a.uploadedBy === ctx.userId || ctx.role === "admin", "Only the person who added a file, or an administrator, can remove it.");
  await ctx.db.transaction(async (tx) => { await tx.delete(attachments).where(eq(attachments.id, id)); await audit(tx, ctx, { entity: a.entity, entityId: a.entityId, action: "remove_file", oldValues: { name: a.fileName } }); });
}
