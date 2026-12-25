/**
 * Upload data: many records of any kind from one file.
 * Every row goes through the same rules as the normal screens. Nothing is saved unless all rows are right,
 * and an upload can be undone as a whole until something uses what it added.
 * Four long lists (accounts, customers, suppliers, items) are saved in bulk here; the rest through services.ts.
 */
import { createHash } from "node:crypto";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  accounts, auditLog, consAdjustments, consEntities, hubRules, items, jvEntries, parties, planScenarios, recurringInvoices, recurringJournals, registerRecords, dashboards, savedReports, uploads, users, whtCategories,
} from "@/db/schema";
import type { Tx } from "@/db/client";
import { readTable } from "@/lib/read-table";
import type { Ctx } from "../core/context";
import { DomainError, assert } from "../core/errors";
import { audit } from "../core/audit";
import { requirePermission } from "../core/permissions";
import { inTx } from "../core/tx";
import { itemValues } from "../inv/items";
import { partySchema } from "../parties";
import { REGISTERS } from "../registers";
import { kindDef, mayUpload } from "./catalog";
import { GOODS, PROVINCE, PROVINCES, TAX, TAXES, YES, amount, dateOrder, low, pick, type Cells } from "./cells";
import { MAX_ROWS, isList, type ListKey, type Mapping, type UploadKind } from "./kinds";
import { uploadStates, waitingToPost } from "./records";
import { planner, saveOne, takeBack, type Plan, type Row, type Unit } from "./services";

export type RowNote = { row: number; text: string };
export type UploadCheck = {
  /** Rows ready to add, already here (left alone) and wrong. */
  ready: number; existing: number; wrong: number;
  existingRows: RowNote[]; mistakes: RowNote[]; warnings: string[]; sample: { code: string; name: string; detail: string }[];
};
type Ready = { n: number; code: string; name: string; detail: string; values: Record<string, unknown> };
type Known = { code: string; name: string; problem?: string | null };

const SHOWN = 200, CHUNK = 500;
const TYPE = { company: "company", "private limited": "company", "pvt ltd": "company", aop: "aop", partnership: "aop", firm: "aop", individual: "individual", person: "individual", "sole proprietor": "individual", "sole proprietorship": "individual" };
const ATL = { active: "active", yes: "active", y: "active", filer: "active", inactive: "inactive", no: "inactive", n: "inactive", "non filer": "inactive", unknown: "unknown", "not checked": "unknown" };
const SIDE = { debit: "dr", dr: "dr", credit: "cr", cr: "cr" };
/** The first digit of an account number sets its kind; the reports read the ledger by these ranges. */
const CLASS: Record<string, (typeof accounts.$inferInsert)["class"]> = { "1": "asset", "2": "liability", "3": "equity", "4": "revenue", "5": "cost_of_sales", "6": "operating_expense", "7": "other", "8": "income_tax" };

const digits = (v: string, size: number, shape: (d: string) => string) => { const d = v.replace(/[\s-]/g, ""); return new RegExp(`^\\d{${size}}$`).test(d) ? shape(d) : v; };
const dbCause = (e: unknown) => ((e as { cause?: unknown })?.cause ?? e) as { code?: string; detail?: string };

/** Per kind: what is already here, how a row becomes a record, and what to mention about the whole file. */
async function reader(tx: Tx, ctx: Ctx, kind: ListKey): Promise<{ known: Map<string, Known>; build: (c: Cells, bad: (m: string) => void) => Omit<Ready, "n" | "code" | "name">; about: (r: Ready[]) => string[]; codeMax: number }> {
  if (kind === "accounts") {
    const all = (await tx.select().from(accounts).where(eq(accounts.companyId, ctx.companyId))).sort((a, b) => (a.code < b.code ? -1 : 1));
    return {
      codeMax: 10, known: new Map(all.map((a) => [a.code.toLowerCase(), { code: a.code, name: a.name }])), about: () => [],
      build: (c, bad) => {
        const cls = CLASS[c.code[0]];
        if (!/^\d{4,10}$/.test(c.code)) bad(`code "${c.code}" must be 4 to 10 digits`); else if (!cls) bad(`code ${c.code}: the first digit must be 1 to 8`);
        const peers = all.filter((a) => a.class === cls), near = peers.filter((a) => a.code < c.code).at(-1) ?? peers[0];
        const names = [...new Set(peers.map((a) => a.category))], category = c.category ? names.find((x) => low(x) === low(c.category)) : near?.category;
        if (cls && !category) bad(`category "${c.category}" is not used for this kind of account. Choose ${names.join("; ")}`);
        const like = peers.filter((a) => a.category === category), usual = like.filter((a) => a.normalBalance === "cr").length > like.length / 2 ? "cr" : "dr";
        const normalBalance = pick(c.side, SIDE, usual, bad, "normal side", "Debit or Credit");
        return { detail: `${category ?? ""}, ${normalBalance === "cr" ? "credit" : "debit"}`, values: { code: c.code, name: c.name, class: cls, category, normalBalance, notes: c.notes || null } };
      },
    };
  }
  if (kind === "items") {
    const [all, accs] = await Promise.all([tx.select({ code: items.code, name: items.name }).from(items).where(eq(items.companyId, ctx.companyId)), tx.select().from(accounts).where(eq(accounts.companyId, ctx.companyId))]);
    const byCode = new Map(accs.map((a) => [a.code, a.id]));
    return {
      codeMax: 30, known: new Map(all.map((a) => [a.code.toLowerCase(), a])), about: () => [],
      build: (c, bad) => {
        const acc = (v: string, what: string) => { if (!v) return null; const id = byCode.get(v.split(/\s/)[0]); if (!id) bad(`${what} ${v} is not in the chart of accounts`); return id ?? null; };
        if (c.hs.length > 15) bad("the HS code is longer than 15 characters"); if (c.uom.length > 40) bad("the unit is longer than 40 characters");
        const goods = pick(c.kind, GOODS, null, bad, "goods or service", "Goods or Service");
        const taxCategory = pick(c.tax, TAX, "standard", bad, "sales tax", TAXES), stocked = pick(c.stocked, YES, false, bad, "keep in stock", "Yes or No") ?? false;
        const costing = pick(c.costing, { average: "average", "average cost": "average", fifo: "fifo", "first in first out": "fifo" }, "average", bad, "costing", "Average or FIFO");
        // A row with a mistake is never saved: the stand-ins only let the other rules report their mistakes too.
        const input = { code: c.code, name: c.name, kind: (goods ?? "goods") as "goods", hsCode: c.hs || null, uom: c.uom || null, taxCategory: (taxCategory ?? "standard") as "standard", retailPrice: amount(c.retail, "retail price", bad), defaultPrice: amount(c.price, "selling price", bad),
          revenueAccountId: acc(c.sales, "sales account"), expenseAccountId: acc(c.purchase, "purchase account"), stocked, inventoryAccountId: stocked ? acc(c.stock || "1330", "stock account") : null, costing: costing ?? "average", reorderLevel: amount(c.reorder, "reorder level", bad, 4) };
        const detail = `${goods === "service" ? "Service" : "Goods"}${stocked ? ", kept in stock" : ""}`;
        try { return { detail, values: itemValues(accs, input) }; } catch (e) { if (!(e instanceof DomainError)) throw e; bad(e.message.replace(/\.$/, "")); return { detail, values: {} }; }
      },
    };
  }
  const buying = kind === "suppliers", [all, wht] = await Promise.all([tx.select().from(parties).where(eq(parties.companyId, ctx.companyId)), tx.select().from(whtCategories).where(and(eq(whtCategories.companyId, ctx.companyId), eq(whtCategories.taxType, "income_tax_wht")))]);
  return {
    codeMax: 20,
    known: new Map(all.map((p) => [p.code.toLowerCase(), { code: p.code, name: p.legalName, problem: (buying ? p.isVendor : p.isCustomer) ? null : `${p.code} ${p.legalName} is already here as a ${buying ? "customer" : "supplier"}. Open it and tick ${buying ? "Supplier" : "Customer"} instead` }])),
    build: (c, bad) => {
      const province = pick(c.province, PROVINCE, null, bad, "province", PROVINCES), registrationType = pick(c.type, TYPE, "company", bad, "type", "Company, AOP or Individual");
      const atlStatus = pick(c.atl, ATL, "unknown", bad, "tax filer", "Active or Inactive"), provincialAuthority = c.authority ? c.authority.toUpperCase() : null;
      if (provincialAuthority && !["SRB", "PRA", "KPRA", "BRA", "ICT"].includes(provincialAuthority)) bad(`provincial tax authority "${c.authority}" is not one of SRB, PRA, KPRA, BRA or ICT`);
      if (c.regNo.length > 30) bad("the provincial registration number is longer than 30 characters");
      const w = buying && c.wht ? wht.find((x) => [low(x.code), low(x.name), low(x.section)].includes(low(c.wht))) : null;
      if (buying && c.wht && !w) bad(`withholding type "${c.wht}" is not one of ${wht.map((x) => x.code).join(", ")}`);
      const days = c.days.replace(/\s*days?$/i, "") || "30"; if (!/^\d{1,3}$/.test(days) || Number(days) > 365) bad(`payment days "${c.days}" must be from 0 to 365`);
      const input = {
        code: c.code, legalName: c.name, isCustomer: !buying, isVendor: buying, registrationType, ntn: digits(c.ntn, 8, (d) => `${d.slice(0, 7)}-${d[7]}`), strn: digits(c.strn, 13, (d) => d), cnic: digits(c.cnic, 13, (d) => `${d.slice(0, 5)}-${d.slice(5, 12)}-${d[12]}`),
        provincialAuthority: ["SRB", "PRA", "KPRA", "BRA", "ICT"].includes(provincialAuthority ?? "") ? provincialAuthority : null, provincialRegNo: c.regNo, province, isSalesTaxRegistered: !!c.strn, atlStatus, atlCheckedOn: null, isNonResident: province === "foreign", onSimulatedInvoiceRegister: false,
        defaultWhtCategoryId: w?.id ?? null, creditLimit: buying ? null : amount(c.limit, "credit limit", bad), paymentTermsDays: /^\d+$/.test(days) ? days : 30, email: c.email, phone: c.phone, address: c.address,
      }, detail = [c.province, c.ntn && `NTN ${input.ntn}`].filter(Boolean).join(", ");
      // As above: stand-ins for words not understood, so that every mistake in the row is listed at once.
      const r = partySchema.safeParse({ ...input, province: province ?? "sindh", registrationType: registrationType ?? "company", atlStatus: atlStatus ?? "unknown" }); if (!r.success) { for (const i of r.error.issues) if (i.path[0] !== "code" && i.path[0] !== "paymentTermsDays") bad(i.message.replace(/\.$/, "")); return { detail, values: {} }; }
      return { detail, values: r.data };
    },
    about: (rows) => {
      const out: string[] = [], seen = new Map(all.filter((p) => p.ntn).map((p) => [p.ntn!, p.code])), same: string[] = [];
      for (const r of rows) { const ntn = r.values.ntn as string | null; if (!ntn) continue; if (seen.has(ntn)) same.push(`${r.code} and ${seen.get(ntn)}`); else seen.set(ntn, r.code); }
      if (same.length) out.push(`The same NTN appears more than once: ${same.slice(0, 5).join("; ")}${same.length > 5 ? `; and ${same.length - 5} more` : ""}. Check they are not the same ${kindDef(kind)!.one} twice.`);
      const n = rows.filter((r) => r.values.atlStatus === "unknown").length; if (n) out.push(`${n} of them ${n === 1 ? "has" : "have"} no tax filer status. ${n === 1 ? "It is" : "They are"} saved as not checked, which can mean a higher tax rate.`);
      const m = buying ? rows.filter((r) => !r.values.defaultWhtCategoryId).length : 0; if (m) out.push(`${m} of them ${m === 1 ? "has" : "have"} no withholding type, so no income tax is held back on ${m === 1 ? "its" : "their"} bills unless you choose one there.`);
      return out;
    },
  };
}

const EXAMPLE = (c: Cells) => Object.values(c).some((v) => v === "EXAMPLE");
const say = (m: string) => { const s = m.trim().replace(/\.$/, ""); return s.charAt(0).toUpperCase() + s.slice(1); };
/** The file's rows under our own column names. */
function cellsOf(def: UploadKind, text: string, map: Mapping): Row[] {
  const { head, rows } = readTable(text), max = def.max ?? MAX_ROWS;
  assert(rows.length, "The file has no rows under its headings."); assert(rows.length <= max, `Upload up to ${max.toLocaleString("en")} rows at a time. This file has ${rows.length.toLocaleString("en")}.`);
  const at = new Map(def.columns.map((c) => { const i = Number(map?.[c.key] ?? -1); return [c.key, Number.isInteger(i) && i >= 0 && i < head.length ? i : -1]; }));
  const missing = def.columns.filter((c) => c.required && at.get(c.key) === -1); assert(!missing.length, `Choose the column for ${missing.map((c) => c.label).join(", ")}.`);
  return rows.map(({ n, c }) => ({ n, c: Object.fromEntries(def.columns.map((x) => [x.key, at.get(x.key)! >= 0 ? c[at.get(x.key)!] ?? "" : ""])) })).filter((r) => !EXAMPLE(r.c));
}
/** Excel turns long numbers into 3.28E+12 and the real digits are lost. */
function shortened(def: UploadKind, c: Cells, bad: (m: string) => void) {
  const cut = def.columns.filter((x) => /^\d(\.\d+)?E\+\d+$/i.test(c[x.key])); for (const x of cut) bad(`Excel has shortened ${x.label} to ${c[x.key]}. Set that column to Number with no decimals in Excel, then save the file again`); return cut.length > 0;
}
const limit = (r: { existingRows: RowNote[]; mistakes: RowNote[]; warnings: string[]; sample: UploadCheck["sample"]; ready: number; wrong: number }): UploadCheck => ({ ...r, existing: r.existingRows.length, existingRows: r.existingRows.slice(0, SHOWN), mistakes: r.mistakes.sort((a, b) => a.row - b.row).slice(0, SHOWN), sample: r.sample.slice(0, 5) });

async function readList(tx: Tx, ctx: Ctx, kind: ListKey, text: string, map: Mapping): Promise<UploadCheck & { rows: Ready[] }> {
  const def = kindDef(kind)!, rows = cellsOf(def, text, map);
  const r = await reader(tx, ctx, kind), ready: Ready[] = [], existingRows: RowNote[] = [], mistakes: RowNote[] = [], wrong = new Set<number>(), inFile = new Map<string, number>();
  for (const { n, c: cells } of rows) {
    const bad = (m: string) => { wrong.add(n); mistakes.push({ row: n, text: say(m) }); }; if (shortened(def, cells, bad)) continue;
    const key = cells.code.toLowerCase(), before = inFile.get(key), here = r.known.get(key);
    if (!cells.code) { bad("the code is blank"); continue; }
    if (cells.code.length > r.codeMax) bad(`code "${cells.code}" is longer than ${r.codeMax} characters`);
    if (before) { bad(`code ${cells.code} is also on row ${before}`); continue; } inFile.set(key, n);
    if (cells.name.length < 2) bad("the name is blank or too short");
    if (here) {
      if (here.problem) bad(here.problem); else if (low(here.name) !== low(cells.name)) bad(`code ${cells.code} is already used by ${here.name}. Change the code, or remove this row if it is the same ${def.one}`);
      else if (!wrong.has(n)) existingRows.push({ row: n, text: `${here.code} ${here.name}` });
      continue;
    }
    for (const x of def.columns) if (x.required && !["code", "name"].includes(x.key) && !cells[x.key]) bad(`${x.label} is blank`);
    const v = r.build(cells, bad); if (!wrong.has(n)) ready.push({ n, code: cells.code, name: cells.name, ...v });
  }
  return { rows: ready, ...limit({ ready: ready.length, wrong: wrong.size, existingRows, mistakes, warnings: ready.length ? r.about(ready) : [], sample: ready.map(({ code, name, detail }) => ({ code, name, detail })) }) };
}

const fingerprint = (kind: string, rows: Row[]) => createHash("sha256").update(JSON.stringify([kind, rows.map((r) => Object.entries(r.c).filter(([, v]) => v).sort(([a], [b]) => (a < b ? -1 : 1)))])).digest("hex");
/** Documents carry nothing that shows they came from this file before, so the same rows are refused a second time. */
async function refuseRepeat(tx: Tx, ctx: Ctx, def: UploadKind, print: string) {
  if (!def.again) return;
  const [old] = await tx.select({ u: uploads }).from(auditLog).innerJoin(uploads, eq(uploads.id, auditLog.entityId)).where(and(eq(auditLog.companyId, ctx.companyId), eq(auditLog.entity, "upload"), eq(auditLog.action, "import"), isNull(uploads.undoneAt), sql`${auditLog.newValues}->>'fingerprint' = ${print}`)).limit(1);
  assert(!old, `These rows were already uploaded from ${old?.u.fileName} on ${old?.u.createdAt.toISOString().slice(0, 10)}, so they would be entered twice. ${def.posts ? "Remove the ones you have already entered." : "Undo that upload first, or leave only the new rows in the file."}`);
}

/** Read a file of documents and save each through its own service, inside the caller's transaction. */
async function trial(tx: Tx, ctx: Ctx, kind: string, def: UploadKind, text: string, map: Mapping) {
  const rows = cellsOf(def, text, map); assert(rows.length, "The file has no rows under its headings."); const print = fingerprint(kind, rows); await refuseRepeat(tx, ctx, def, print);
  const wrong = new Set<number>(), mistakes: RowNote[] = [], existingRows: RowNote[] = [], sample: UploadCheck["sample"] = [], warnings: string[] = [], ids: number[] = [], seen = new Map<string, number>();
  const fail = (n: number, m: string) => { const text = say(m); wrong.add(n); if (!mistakes.some((x) => x.row === n && x.text === text)) mistakes.push({ row: n, text }); };
  const days = def.columns.filter((c) => c.type === "date"), order = dateOrder(rows.flatMap((r) => days.map((c) => r.c[c.key]))); if (order.unsure) warnings.push("Dates such as 05/12/2026 are read as day, month, year: 5 December 2026.");
  // Rows with the same document number belong together, wherever they are in the file.
  const units = new Map<string, Unit>();
  for (const r of rows) {
    if (shortened(def, r.c, (m) => fail(r.n, m))) continue; const own = def.group ? r.c[def.group] : ""; if (def.group && !own) { fail(r.n, `${def.columns.find((c) => c.key === def.group)!.label} is blank`); continue; }
    const key = def.group ? own.toLowerCase() : String(r.n), u = units.get(key); if (u) u.rows.push(r); else units.set(key, { key: own, rows: [r] });
  }
  const plan = await planner(tx, ctx, kind, def, fail, order.monthFirst); let ready = 0;
  for (const u of units.values()) {
    const first = u.rows[0], head: Row = { n: first.n, c: { ...first.c } };
    for (const c of def.columns.filter((x) => !x.line)) {
      for (const r of u.rows.slice(1)) { const v = r.c[c.key]; if (!v) continue; if (!head.c[c.key]) head.c[c.key] = v; else if (low(v) !== low(head.c[c.key]) || v.startsWith("-") !== head.c[c.key].startsWith("-")) fail(r.n, `${c.label} is not the same as on row ${first.n}, though both belong to ${def.one} ${u.key}`); }
      if (c.required && !head.c[c.key]) fail(first.n, `${c.label} is blank`);
    }
    for (const r of u.rows) for (const c of def.columns) if (c.line && c.required && !r.c[c.key]) fail(r.n, `${c.label} is blank`);
    let p: Plan; try { p = plan(u, head); } catch (e) { if (!(e instanceof DomainError)) throw e; fail(first.n, e.message); continue; }
    if (p.same !== undefined) { const before = seen.get(p.same); if (before) { fail(first.n, `this is the same ${def.one} as row ${before}`); continue; } seen.set(p.same, first.n); }
    if (u.rows.some((r) => wrong.has(r.n))) continue;
    if (p.existing) { existingRows.push({ row: first.n, text: p.existing }); continue; }
    const r = await saveOne(tx, ctx, p);
    if ("error" in r) { const at = /^Line (\d+)[:,]\s*(.*)$/s.exec(r.error), row = at && u.rows[Number(at[1]) - 1]; fail(row ? row.n : first.n, row ? at![2] : r.error); }
    else { ids.push(r.id); ready++; if (sample.length < 5) sample.push({ code: p.code, name: p.name, detail: p.detail }); }
  }
  return { ids, print, check: limit({ ready, wrong: wrong.size, existingRows, mistakes, warnings, sample }) };
}
class TakeBack extends Error { constructor(readonly check: UploadCheck) { super("trial run"); } }

function allow(ctx: Ctx, kind: unknown): UploadKind {
  const def = kindDef(kind); assert(def, "Choose what you are uploading."); requirePermission(ctx, def.perm); assert(mayUpload(ctx, def), `${def.label} is not in your responsibilities.`, "forbidden"); return def;
}

/** Read a file and say what would happen. Saves nothing. */
export async function checkUpload(ctx: Ctx, kind: string, text: string, map: Mapping): Promise<UploadCheck> {
  const def = allow(ctx, kind); if (isList(kind)) { const { rows: _rows, ...r } = await readList(ctx.db as unknown as Tx, ctx, kind, text, map); return r; }
  try { return await ctx.db.transaction(async (tx) => { throw new TakeBack((await trial(tx as unknown as Tx, ctx, kind, def, text, map)).check); }); } catch (e) { if (e instanceof TakeBack) return e.check; throw e; }
}

const TABLE = { accounts, customers: parties, suppliers: parties, items } as const, ENTITY = { accounts: "account", customers: "party", suppliers: "party", items: "item" } as const;

/** Check the file again and add every row, or none. */
export async function importUpload(ctx: Ctx, kind: string, text: string, map: Mapping, fileName: string) {
  const def = allow(ctx, kind), file = fileName?.trim().slice(0, 120) || "pasted rows";
  return inTx(ctx, async (tx) => {
    const sure = (r: UploadCheck) => { assert(!r.wrong, `${r.wrong} row(s) have mistakes, so nothing was saved. Check the file again.`); assert(r.ready, "There is nothing new in this file, so nothing was added."); };
    let ids: number[] = [], skipped = 0, print: string | undefined;
    if (isList(kind)) { const r = await readList(tx, ctx, kind, text, map); sure(r); skipped = r.existing; ids = await insertList(tx, ctx, kind, r.rows, file); }
    else { const r = await trial(tx, ctx, kind, def, text, map); sure(r.check); ({ ids, print } = r); skipped = r.check.existing; }
    const [u] = await tx.insert(uploads).values({ companyId: ctx.companyId, kind, fileName: file, added: ids.length, skipped, recordIds: ids, createdBy: ctx.userId }).returning({ id: uploads.id });
    await audit(tx, ctx, { entity: "upload", entityId: u.id, action: "import", newValues: { name: def.label, file, added: ids.length, skipped, ...(print ? { fingerprint: print } : {}) } });
    return { id: u.id, added: ids.length, skipped };
  });
}
async function insertList(tx: Tx, ctx: Ctx, kind: ListKey, rows: Ready[], file: string) {
  const ids: number[] = [];
  for (let i = 0; i < rows.length; i += CHUNK) {
    const part = rows.slice(i, i + CHUNK), made = await tx.insert(TABLE[kind] as typeof parties).values(part.map((x) => ({ ...x.values, companyId: ctx.companyId }) as never)).returning({ id: parties.id, code: parties.code });
    const byCode = new Map(made.map((m) => [m.code, m.id])); ids.push(...made.map((m) => m.id));
    await tx.insert(auditLog).values(part.map((x) => ({ companyId: ctx.companyId, userId: ctx.userId, entity: ENTITY[kind], entityId: byCode.get(x.code)!, action: "create", newValues: x.values as never, reason: `Uploaded from ${file}` })));
  }
  return ids;
}

/** Past uploads of what this person may upload. */
export async function listUploads(ctx: Ctx, limit = 20, only?: string) {
  const rows = await ctx.db.select({ u: uploads, by: users.name }).from(uploads).innerJoin(users, eq(users.id, uploads.createdBy)).where(and(eq(uploads.companyId, ctx.companyId), only ? eq(uploads.kind, only) : undefined)).orderBy(desc(uploads.id)).limit(200);
  const mine = rows.flatMap(({ u, by }) => { const def = kindDef(u.kind); return def && mayUpload(ctx, def) ? [{ id: u.id, kind: u.kind, ids: u.recordIds, label: def.label, file: u.fileName, added: u.added, skipped: u.skipped, at: u.createdAt, by, undoneAt: u.undoneAt, canUndo: !u.undoneAt && !def.posts }] : []; }).slice(0, limit);
  const out = []; for (const { ids, ...u } of mine) { const states = u.undoneAt ? [] : await uploadStates(ctx, u.kind, ids); out.push({ ...u, states, waiting: waitingToPost(u.kind, states) }); } return out;
}

/** Ids and account codes kept inside saved templates and settings, where the database itself does not guard the link. */
async function usedInTemplates(tx: Tx, ctx: Ctx, kind: string, ids: Set<number>, codes: Set<string>): Promise<string | null> {
  const co = ctx.companyId, id = kind === "accounts" ? /account/i : kind === "items" ? /item/i : kind === "departments" ? /department|dept/i : kind === "locations" ? /location/i : kind === "projects" ? /project/i : /party|customer|vendor|supplier/i;
  const hit = (v: unknown, key = ""): boolean => {
    if (Array.isArray(v)) return v.some((x) => hit(x, key));
    if (v && typeof v === "object") return Object.entries(v).some(([k, x]) => (kind === "accounts" && codes.has(k)) || hit(x, k));
    if (v === null || v === undefined || v === "") return false;
    return (id.test(key) && ids.has(Number(v))) || (kind === "accounts" && typeof v === "string" && v.split(/[\s,;-]+/).some((x) => codes.has(x)));
  };
  const places: [string, unknown[]][] = [
    ["a recurring journal", await tx.select({ v: recurringJournals.lines }).from(recurringJournals).where(eq(recurringJournals.companyId, co))],
    ["a recurring invoice", await tx.select({ v: recurringInvoices.lines }).from(recurringInvoices).where(eq(recurringInvoices.companyId, co))],
    ["an accounting hub rule", await tx.select({ v: hubRules.lines }).from(hubRules).where(eq(hubRules.companyId, co))],
    ["a saved report", await tx.select({ v: savedReports.definition }).from(savedReports).where(eq(savedReports.companyId, co))],
    ["a dashboard", (await tx.select({ v: dashboards.definition }).from(dashboards).where(eq(dashboards.companyId, co))).map((d) => d.v.filters)],
    ["a forecast scenario", await tx.select({ v: planScenarios.drivers }).from(planScenarios).where(eq(planScenarios.companyId, co))],
    ["a group company", await tx.select({ v: consEntities.accountMap }).from(consEntities).where(eq(consEntities.companyId, co))],
    ["a group adjustment", await tx.select({ v: consAdjustments.lines }).from(consAdjustments)],
    ["a joint venture entry", await tx.select({ v: jvEntries.detail }).from(jvEntries)],
  ];
  for (const [where, rows] of places) if (hit(rows)) return where;
  const types = kind === "customers" || kind === "suppliers" ? ["customer", "supplier"] : kind === "banks" ? ["bank"] : [];
  if (types.length) for (const r of await tx.select().from(registerRecords).where(eq(registerRecords.companyId, co))) {
    const def = REGISTERS[r.register]; if (def?.fields.some((f) => !!f.type && types.includes(f.type) && ids.has(Number(r.data[f.key] || NaN)))) return `the register ${def.title}`;
  }
  return null;
}

/** Take back everything one upload added. Refused as a whole when anything already uses one of the records. */
export async function undoUpload(ctx: Ctx, id: number): Promise<number> {
  return inTx(ctx, async (tx) => {
    const [u] = await tx.select().from(uploads).where(and(eq(uploads.id, id), eq(uploads.companyId, ctx.companyId))).for("update"); assert(u, "Upload not found.", "not_found");
    const kind = u.kind, def = allow(ctx, kind); assert(!u.undoneAt, "This upload has already been undone.");
    const done = async (n: number) => { await tx.update(uploads).set({ undoneAt: new Date(), undoneBy: ctx.userId }).where(eq(uploads.id, id)); await audit(tx, ctx, { entity: "upload", entityId: id, action: "undo", oldValues: { name: def.label, file: u.fileName, added: n } }); return n; };
    if (!isList(kind)) {
      if (["departments", "locations", "projects", "banks"].includes(kind)) { const where = await usedInTemplates(tx, ctx, kind, new Set(u.recordIds), new Set()); assert(!where, `One of these ${def.many} is used in ${where}, so the upload cannot be undone.`); }
      return done(await takeBack(tx, ctx, kind, def, u.recordIds, `Upload of ${u.fileName} undone`));
    }
    const table = TABLE[kind] as typeof parties, gone: { id: number; code: string }[] = [];
    for (let i = 0; i < u.recordIds.length; i += CHUNK) gone.push(...(await tx.select({ id: table.id, code: table.code }).from(table).where(and(eq(table.companyId, ctx.companyId), inArray(table.id, u.recordIds.slice(i, i + CHUNK))))));
    const where = await usedInTemplates(tx, ctx, kind, new Set(gone.map((g) => g.id)), new Set(gone.map((g) => g.code))); assert(!where, `One of these ${def.many} is used in ${where}, so the upload cannot be undone.`);
    try {
      for (let i = 0; i < gone.length; i += CHUNK) await tx.delete(table).where(inArray(table.id, gone.slice(i, i + CHUNK).map((g) => g.id)));
    } catch (e) {
      const c = dbCause(e); if (c?.code !== "23503") throw e;
      const used = gone.find((g) => g.id === Number(/\(id\)=\((\d+)\)/.exec(c.detail ?? "")?.[1])); throw new DomainError(`${used ? `${used.code} is` : `Some of these ${def.many} are`} already used elsewhere, so the upload cannot be undone.`);
    }
    for (let i = 0; i < gone.length; i += CHUNK) await tx.insert(auditLog).values(gone.slice(i, i + CHUNK).map((g) => ({ companyId: ctx.companyId, userId: ctx.userId, entity: ENTITY[kind], entityId: g.id, action: "delete", oldValues: { code: g.code } as never, reason: `Upload of ${u.fileName} undone` })));
    return done(gone.length);
  });
}
