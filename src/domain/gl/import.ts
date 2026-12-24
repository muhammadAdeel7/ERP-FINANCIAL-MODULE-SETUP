/** Journals from a spreadsheet, and copies of earlier journals. Both create drafts that go through approval as usual. */
import { eq } from "drizzle-orm";
import { accounts, departments, locations } from "@/db/schema";
import type { Ctx } from "../core/context";
import { assert } from "../core/errors";
import { isDate } from "../core/dates";
import { requirePermission } from "../core/permissions";
import { D, sum } from "../money";
import { createJournal, getJournal, type JournalInput } from "./journals";

/** Split one CSV or tab-separated line, honouring quotes. */
export function splitRow(line: string): string[] {
  if (line.includes("\t")) return line.split("\t").map((c) => c.trim());
  const out: string[] = []; let cur = "", q = false;
  for (let i = 0; i < line.length; i++) { const ch = line[i]; if (q) { if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; } else if (ch === '"') q = true; else if (ch === ",") { out.push(cur.trim()); cur = ""; } else cur += ch; }
  return [...out, cur.trim()];
}
export const IMPORT_COLUMNS = ["Journal", "Date", "Description", "Account", "Debit", "Credit", "Department", "Location", "Line note"];

/** Rows with the same value in the first column make one journal. Nothing is saved unless every row is right. */
export async function importJournals(ctx: Ctx, text: string) {
  requirePermission(ctx, "journal.create");
  const rows = text.replace(/^\uFEFF/, "").split(/\r?\n/).map((l, i) => ({ n: i + 1, c: splitRow(l) })).filter((r) => r.c.some(Boolean)); if (rows[0]?.c[0]?.toLowerCase() === "journal") rows.shift();
  assert(rows.length, "No rows found."); assert(rows.length <= 2000, "Import up to 2,000 lines at a time.");
  const accs = new Map((await ctx.db.select().from(accounts).where(eq(accounts.companyId, ctx.companyId))).map((a) => [a.code, a])), deps = await ctx.db.select().from(departments).where(eq(departments.companyId, ctx.companyId)), locs = await ctx.db.select().from(locations).where(eq(locations.companyId, ctx.companyId));
  const errors: string[] = [], groups = new Map<string, JournalInput>();
  for (const { n, c } of rows) {
    const [key, date, desc, code, dr, cr, dept, loc, note] = c, bad = (m: string) => errors.push(`Row ${n}: ${m}`), amt = (v?: string) => (v ?? "").replace(/,/g, "") || "0";
    const a = accs.get(code), d = dept ? deps.find((x) => x.code.toLowerCase() === dept.toLowerCase()) : null, l = loc ? locs.find((x) => x.code.toLowerCase() === loc.toLowerCase()) : null;
    if (!key) bad("the Journal column is blank"); if (!isDate(date)) bad(`date "${date ?? ""}" must look like 2026-12-31`); if (!a) bad(`account ${code || "(blank)"} does not exist`); else if (a.isControl) bad(`${a.code} ${a.name} is a control account`); else if (!a.isActive) bad(`${a.code} is inactive`);
    if (dept && !d) bad(`department ${dept} does not exist`); if (loc && !l) bad(`location ${loc} does not exist`);
    if (![dr, cr].every((v) => /^\d+(\.\d{1,2})?$/.test(amt(v)))) { bad("debit and credit must be plain amounts"); continue; }
    if (D(amt(dr)).gt(0) === D(amt(cr)).gt(0)) bad("enter a debit or a credit, not both");
    if (!key || !a) continue;
    const j = groups.get(key) ?? { journalDate: date, description: desc || `Imported journal ${key}`, lines: [] };
    if (j.journalDate !== date) bad(`journal ${key} has more than one date`);
    j.lines.push({ accountId: a.id, debit: amt(dr), credit: amt(cr), departmentId: d?.id ?? null, locationId: l?.id ?? null, description: note || null }); groups.set(key, j);
  }
  for (const [k, j] of groups) { const diff = sum(j.lines.map((l) => l.debit)).minus(sum(j.lines.map((l) => l.credit))); if (!diff.isZero()) errors.push(`Journal ${k} is out of balance by ${diff.abs().toFixed(2)}`); }
  assert(!errors.length, errors.slice(0, 8).join(". ") + (errors.length > 8 ? `. And ${errors.length - 8} more.` : "."));
  // One transaction for the whole file: a closed month in one journal keeps the others from being saved.
  return ctx.db.transaction(async (tx) => { const made: string[] = []; for (const j of groups.values()) made.push((await createJournal({ ...ctx, db: tx as unknown as Ctx["db"] }, j))!.number); return made; });
}

export async function copyJournal(ctx: Ctx, id: number, date: string, opposite = false) {
  requirePermission(ctx, "journal.create"); assert(isDate(date), "Enter the date for the new journal, like 2026-12-31.");
  const { journal, lines } = await getJournal(ctx, id);
  assert(["manual", "opening"].includes(journal.source), "Only manual journals can be copied; documents make their own.");
  return (await createJournal(ctx, { journalDate: date, description: journal.description, lines: lines.map(({ line: l }) => ({ accountId: l.accountId, debit: opposite ? l.credit : l.debit, credit: opposite ? l.debit : l.credit, description: l.description, departmentId: l.departmentId, locationId: l.locationId, partyId: l.partyId })) }))!.id;
}
