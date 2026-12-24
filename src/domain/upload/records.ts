/** What became of an upload: the records it added, the state of each, and posting those that still wait. */
import { and, eq, inArray } from "drizzle-orm";
import { accounts, apBills, apPayments, arInvoices, arReceipts, assetCategories, bankAccounts, bankTransfers, departments, employees, exchangeRates, expenseCategories, expenseClaims, fixedAssets, items, journalLines, journals, locations, parties, projects, purchaseOrders, registerRecords, stockDocs, timesheets, uploads, users } from "@/db/schema";
import type { Tx } from "@/db/client";
import type { Ctx } from "../core/context";
import { DomainError, assert } from "../core/errors";
import { audit } from "../core/audit";
import { can } from "../core/permissions";
import { inTx, within } from "../core/tx";
import { D } from "../money";
import { postBill } from "../ap/bills";
import { postInvoice } from "../ar/invoices";
import { postUploadedJournal } from "../gl/journals";
import { kindDef, mayUpload, registerOfKind } from "./catalog";

/** Where each kind is kept, and the page of one record where it has one. */
const PLACE: Record<string, readonly [unknown, string?]> = {
  journals: [journals, "/gl/journals"], assets: [fixedAssets, "/fa/assets"], assetCategories: [assetCategories], accounts: [accounts, "/gl/accounts"], invoices: [arInvoices, "/ar/invoices"], receipts: [arReceipts, "/ar/receipts"], customers: [parties, "/parties"], suppliers: [parties, "/parties"],
  bills: [apBills, "/ap/bills"], payments: [apPayments, "/ap/payments"], orders: [purchaseOrders, "/ap/orders"], claims: [expenseClaims, "/ap/expenses"], expenseCategories: [expenseCategories], items: [items, "/items"], stock: [stockDocs, "/inv/entries"],
  banks: [bankAccounts], transfers: [bankTransfers], rates: [exchangeRates], employees: [employees, "/pay/employees"], departments: [departments], locations: [locations], projects: [projects, "/projects"], timesheets: [timesheets],
};
const place = (kind: string) => (registerOfKind(kind) ? ([registerRecords] as const) : PLACE[kind]);
/** Kinds whose records do nothing in the ledger until they are posted, and may be posted together. */
const POSTS: Record<string, { from: string[]; run: (c: Ctx, id: number, why: string) => Promise<unknown> }> = {
  journals: { from: ["draft", "pending_approval", "approved"], run: postUploadedJournal }, invoices: { from: ["draft"], run: (c, id) => postInvoice(c, id) }, bills: { from: ["draft"], run: (c, id) => postBill(c, id) },
};
type Rec = Record<string, unknown> & { id: number };
async function load(tx: Tx, ctx: Ctx, kind: string, ids: number[]): Promise<Rec[]> {
  const p = place(kind); if (!p) return []; const table = p[0] as typeof journals, out: Rec[] = [];
  for (let i = 0; i < ids.length; i += 500) out.push(...((await tx.select().from(table).where(and(eq(table.companyId, ctx.companyId), inArray(table.id, ids.slice(i, i + 500))))) as unknown as Rec[]));
  const at = new Map(ids.map((id, i) => [id, i])); return out.sort((a, b) => at.get(a.id)! - at.get(b.id)!);
}

/** How many records of one upload are in each state, such as 49 draft and 1 posted. Empty for lists that have no states. */
export async function uploadStates(ctx: Ctx, kind: string, ids: number[]): Promise<[string, number][]> {
  const table = place(kind)?.[0] as typeof journals | undefined; if (!table || !("status" in table)) return []; const n = new Map<string, number>();
  for (let i = 0; i < ids.length; i += 500) for (const r of await ctx.db.select({ s: table.status }).from(table).where(and(eq(table.companyId, ctx.companyId), inArray(table.id, ids.slice(i, i + 500))))) n.set(String(r.s), (n.get(String(r.s)) ?? 0) + 1);
  return [...n];
}
/** How many records of one upload can still be posted together. */
export const waitingToPost = (kind: string, states: [string, number][]) => states.reduce((a, [s, n]) => a + (POSTS[kind]?.from.includes(s) ? n : 0), 0);

async function own(tx: Tx, ctx: Ctx, id: number, lock = false) {
  const q = tx.select().from(uploads).where(and(eq(uploads.id, id), eq(uploads.companyId, ctx.companyId))), [u] = lock ? await q.for("update") : await q, def = u ? kindDef(u.kind) : null;
  assert(u && def, "Upload not found.", "not_found"); assert(mayUpload(ctx, def), `${def.label} is not in your responsibilities.`, "forbidden"); return { u, def };
}

export async function uploadRecords(ctx: Ctx, id: number) {
  const tx = ctx.db as unknown as Tx, { u, def } = await own(tx, ctx, id), rows = await load(tx, ctx, u.kind, u.recordIds), page = place(u.kind)?.[1];
  const partyIds = [...new Set(rows.flatMap((r) => [r.customerId, r.vendorId]).filter((x): x is number => typeof x === "number"))], names = new Map(partyIds.length ? (await ctx.db.select({ id: parties.id, n: parties.legalName }).from(parties).where(inArray(parties.id, partyIds))).map((p) => [p.id, p.n]) : []);
  const sums = new Map<number, string>(); if (u.kind === "journals" && rows.length) for (const l of await ctx.db.select({ j: journalLines.journalId, d: journalLines.debit }).from(journalLines).where(inArray(journalLines.journalId, rows.map((r) => r.id)))) sums.set(l.j, D(sums.get(l.j) ?? 0).plus(l.d).toFixed(2));
  const first = (r: Rec, keys: string[]) => { const k = keys.find((x) => r[x] !== null && r[x] !== undefined && r[x] !== ""); return k ? String(r[k]) : ""; }, states = await uploadStates(ctx, u.kind, u.recordIds);
  const [by] = await ctx.db.select({ n: users.name }).from(users).where(eq(users.id, u.createdBy));
  return {
    id, kind: u.kind, label: def.label, one: def.one, many: def.many, list: def.list, file: u.fileName, added: u.added, at: u.createdAt, by: by?.n ?? "", undoneAt: u.undoneAt, states, waiting: u.undoneAt || !can(ctx, def.perm) ? 0 : waitingToPost(u.kind, states),
    rows: rows.map((r) => ({
      id: r.id, href: page ? `${page}/${r.id}` : null, number: first(r, ["number", "code", "currency", "person", "title", "name"]) || `#${r.id}`, name: names.get(Number(r.customerId ?? r.vendorId)) ?? first(r, ["description", "legalName", "name", "purpose", "reason", "reference", "note", "source"]),
      date: first(r, ["journalDate", "invoiceDate", "billDate", "receiptDate", "paymentDate", "orderDate", "claimDate", "docDate", "inServiceDate", "transferDate", "rateDate", "workDate", "startDate", "joinDate", "dueDate"]),
      // Employees show no amount here, and stock entries only once they are valued.
      amount: sums.get(r.id) ?? (first(r, ["total", "amountReceived", "grossAmount", "cost", "amount"]) || null), status: r.status ? String(r.status) : null,
    })),
  };
}

/** Post everything in one upload that still waits, or nothing when one of them cannot be posted. */
export async function postUpload(ctx: Ctx, id: number): Promise<number> {
  return inTx(ctx, async (tx) => {
    const { u, def } = await own(tx, ctx, id, true), how = POSTS[u.kind]; assert(how, `${def.label} are not posted from here.`); assert(!u.undoneAt, "This upload has been undone.");
    const rows = (await load(tx, ctx, u.kind, u.recordIds)).filter((r) => how.from.includes(String(r.status))); assert(rows.length, "Everything in this upload is already posted.");
    for (const r of rows) try { await how.run(within(ctx, tx), r.id, `Uploaded from ${u.fileName}`); } catch (e) { if (e instanceof DomainError) throw new DomainError(`${String(r.number)}: ${e.message} Nothing was posted.`); throw e; }
    await audit(tx, ctx, { entity: "upload", entityId: id, action: "post", newValues: { name: def.label, file: u.fileName, posted: rows.length } }); return rows.length;
  });
}
