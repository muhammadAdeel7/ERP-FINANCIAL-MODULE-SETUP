/**
 * Group accounts (IFRS 10, IAS 21, IFRS 3). The parent is this ledger; each subsidiary's trial balance is brought in,
 * mapped to our accounts and translated: assets and liabilities at the closing rate, income and costs at the average
 * rate, equity at the historical rate, with the difference shown as a translation reserve.
 *   Acquisition   goodwill = price paid + minority's share of net assets − net assets acquired (a bargain goes to reserves)
 *   Minority      (100% − ownership) of the subsidiary's net assets and profit
 *   Equity method associates come in on one line: cost + our share of what they have earned since
 * Balances between group companies are not matched automatically; remove them with an elimination entry.
 */
import { and, asc, desc, eq, lt } from "drizzle-orm";
import { accounts, consAdjustments, consEntities, consPacks, consRuns, type ConsBalance, type ConsResult } from "@/db/schema";
import type { Tx } from "@/db/client";
import type { Ctx } from "./core/context";
import { assert } from "./core/errors";
import { audit } from "./core/audit";
import { notifyDeclined } from "./notifications";
import { nextNumber } from "./core/sequences";
import { requirePermission } from "./core/permissions";
import { isDate } from "./core/dates";
import { inTx } from "./core/tx";
import { D, formatMoney, round2, sum, type Decimal } from "./money";
import { fiscalYearForDate } from "./gl/periods";
import { trialBalance } from "./reports";

export const GOODWILL = "GOODWILL", MINORITY = "MINORITY", TRANSLATION = "TRANSLATION", RESERVES = "3040", ASSOCIATE_PROFIT = "7040";
const SPECIAL: Record<string, { name: string; class: string }> = { [GOODWILL]: { name: "Goodwill", class: "asset" }, [MINORITY]: { name: "Non-controlling interests", class: "equity" }, [TRANSLATION]: { name: "Translation reserve", class: "equity" } };
const PL = ["revenue", "cost_of_sales", "operating_expense", "other", "income_tax"];

export async function saveEntity(ctx: Ctx, i: { id?: number | null; code: string; name: string; ownership: string; method: string; currency: string; acquiredOn: string; investmentCost?: string; investmentAccountId?: number | null; netAssetsAcquired?: string; accountMap?: string }) {
  requirePermission(ctx, "group.manage"); assert(i.code?.trim() && i.name?.trim(), "Enter a code and a name."); assert(isDate(i.acquiredOn), "Enter the date it was acquired.");
  const own = D(i.ownership || 0); assert(own.gt(0) && own.lte(100), "Ownership must be above 0% and at most 100%."); assert(i.method === "full" || i.method === "equity", "Choose how it is included."); assert(/^[A-Z]{3}$/.test((i.currency || "").toUpperCase()), "Enter the currency as three letters, such as PKR.");
  assert(i.method !== "full" || own.gt(50), "Full consolidation needs control, normally more than 50%. Use the equity method below that.");
  const map: Record<string, string> = {};
  for (const line of (i.accountMap ?? "").split(/\r?\n/).filter((l) => l.trim())) { const [a, b] = line.split(/[=,]/).map((x) => x.trim()); assert(a && b, `Account mapping "${line}": write it as their code = our code.`); map[a] = b; }
  return inTx(ctx, async (tx) => {
    const codes = await tx.select().from(accounts).where(eq(accounts.companyId, ctx.companyId)); for (const b of Object.values(map)) assert(codes.some((c) => c.code === b), `Account mapping: ${b} is not in our chart of accounts.`);
    if (D(i.investmentCost || 0).gt(0)) assert(codes.some((c) => c.id === i.investmentAccountId), "Choose the account that holds the investment.");
    const v = { code: i.code.trim().toUpperCase(), name: i.name.trim(), ownership: own.toFixed(4), method: i.method, currency: i.currency.toUpperCase(), acquiredOn: i.acquiredOn, investmentCost: round2(i.investmentCost || 0).toFixed(2), investmentAccountId: i.investmentAccountId ?? null, netAssetsAcquired: round2(i.netAssetsAcquired || 0).toFixed(2), accountMap: map };
    if (i.id) { const [old] = await tx.select().from(consEntities).where(and(eq(consEntities.id, i.id), eq(consEntities.companyId, ctx.companyId))); assert(old, "Company not found."); await tx.update(consEntities).set(v).where(eq(consEntities.id, i.id)); await audit(tx, ctx, { entity: "group_company", entityId: i.id, action: "update", oldValues: old, newValues: v }); return i.id; }
    const [e] = await tx.insert(consEntities).values({ ...v, companyId: ctx.companyId, createdBy: ctx.userId }).returning(); await audit(tx, ctx, { entity: "group_company", entityId: e.id, action: "create", newValues: v }); return e.id;
  });
}
export const listEntities = (ctx: Ctx) => ctx.db.select().from(consEntities).where(eq(consEntities.companyId, ctx.companyId)).orderBy(asc(consEntities.code));

async function loadRun(tx: Tx, ctx: Ctx, id: number) { const [r] = await tx.select().from(consRuns).where(and(eq(consRuns.id, id), eq(consRuns.companyId, ctx.companyId))); assert(r, "Group accounts not found.", "not_found"); return r; }
const editable = (r: typeof consRuns.$inferSelect) => assert(r.status === "draft", "These group accounts have been sent for approval, so they cannot be changed.");

export async function createRun(ctx: Ctx, i: { fromDate: string; asOf: string }) {
  requirePermission(ctx, "group.manage"); assert(isDate(i.fromDate) && isDate(i.asOf) && i.asOf > i.fromDate, "Enter the first and last day of the year or period.");
  return inTx(ctx, async (tx) => {
    const number = await nextNumber(tx, ctx.companyId, "cons_run", (await fiscalYearForDate(tx, ctx.companyId, i.asOf)).taxYear);
    const [r] = await tx.insert(consRuns).values({ companyId: ctx.companyId, number, fromDate: i.fromDate, asOf: i.asOf, createdBy: ctx.userId }).returning(); await audit(tx, ctx, { entity: "group_accounts", entityId: r.id, action: "create", newValues: { number, asOf: i.asOf } }); return r.id;
  });
}

/** Rows of code, name, debit, credit (or code, name, signed amount). */
export function parseBalances(text: string): ConsBalance[] {
  const split = (l: string) => (l.match(/("([^"]|"")*"|[^,\t]*)(,|\t|$)/g) ?? []).map((c) => c.replace(/[,\t]$/, "").replace(/^"|"$/g, "").replace(/""/g, '"').trim());
  const out: ConsBalance[] = [];
  for (const [n, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue; const c = split(line), nums = c.slice(2).map((x) => x.replace(/,/g, "")).filter((x) => x !== "");
    if (n === 0 && nums.length && nums.every((x) => isNaN(Number(x)))) continue; // heading row
    assert(c[0] && nums.every((x) => !isNaN(Number(x))), `Row ${n + 1}: expected account code, name, debit, credit.`);
    const amount = c.length >= 4 && (c[3] ?? "") !== "" ? D((c[2] || "0").replace(/,/g, "")).minus(c[3].replace(/,/g, "")) : D(nums[0] ?? 0); if (!amount.isZero()) out.push({ code: c[0], name: c[1] || c[0], amount: round2(amount).toFixed(2) });
  }
  return out;
}

export async function savePack(ctx: Ctx, runId: number, i: { entityId: number; text: string; closingRate?: string; averageRate?: string; equityRate?: string }) {
  requirePermission(ctx, "group.manage"); const balances = parseBalances(i.text); assert(balances.length > 1, "Paste the company's trial balance.");
  const diff = sum(balances.map((b) => b.amount)); assert(diff.isZero(), `The trial balance does not balance: debits and credits differ by ${formatMoney(diff.abs())}.`);
  return inTx(ctx, async (tx) => {
    editable(await loadRun(tx, ctx, runId)); const [e] = await tx.select().from(consEntities).where(and(eq(consEntities.id, i.entityId), eq(consEntities.companyId, ctx.companyId))); assert(e, "Company not found.");
    const known = new Set((await tx.select({ c: accounts.code }).from(accounts).where(eq(accounts.companyId, ctx.companyId))).map((a) => a.c)), missing = balances.filter((b) => !known.has(e.accountMap[b.code] ?? b.code));
    assert(!missing.length, `These codes are not in our chart of accounts: ${missing.slice(0, 8).map((m) => m.code).join(", ")}. Add them to the account mapping of ${e.name}.`);
    const own = e.currency === "PKR", rate = (x: string | undefined, label: string) => { if (own) return "1"; const r = D(x || 0); assert(r.gt(0), `Enter the ${label} rate for ${e.currency}.`); return r.toFixed(6); };
    const v = { closingRate: rate(i.closingRate, "closing"), averageRate: rate(i.averageRate, "average"), equityRate: rate(i.equityRate, "historical"), balances, createdBy: ctx.userId };
    await tx.insert(consPacks).values({ ...v, runId, entityId: e.id }).onConflictDoUpdate({ target: [consPacks.runId, consPacks.entityId], set: v });
    await audit(tx, ctx, { entity: "group_accounts", entityId: runId, action: "import", newValues: { name: e.name, accounts: balances.length } }); return balances.length;
  });
}

export async function addAdjustment(ctx: Ctx, runId: number, i: { description: string; lines: { code: string; debit?: string; credit?: string }[] }) {
  requirePermission(ctx, "group.manage"); assert(i.description?.trim(), "Say what the entry is for.");
  const lines = i.lines.filter((l) => l.code).map((l) => ({ code: l.code, amount: round2(l.debit || 0).minus(round2(l.credit || 0)).toFixed(2) })).filter((l) => !D(l.amount).isZero());
  assert(lines.length >= 2, "Enter at least two lines."); assert(sum(lines.map((l) => l.amount)).isZero(), "Debits and credits must be equal.");
  return inTx(ctx, async (tx) => {
    editable(await loadRun(tx, ctx, runId)); const known = new Set((await tx.select({ c: accounts.code }).from(accounts).where(eq(accounts.companyId, ctx.companyId))).map((a) => a.c)); for (const l of lines) assert(known.has(l.code) || Object.hasOwn(SPECIAL, l.code), `Account ${l.code} is not in the chart of accounts.`);
    const [a] = await tx.insert(consAdjustments).values({ runId, description: i.description.trim(), lines, createdBy: ctx.userId }).returning(); await audit(tx, ctx, { entity: "group_accounts", entityId: runId, action: "create_entry", newValues: { name: a.description, lines } }); return a.id;
  });
}
export async function removeAdjustment(ctx: Ctx, id: number) {
  requirePermission(ctx, "group.manage");
  await inTx(ctx, async (tx) => { const [a] = await tx.select().from(consAdjustments).where(eq(consAdjustments.id, id)); assert(a, "Entry not found."); editable(await loadRun(tx, ctx, a.runId)); await tx.delete(consAdjustments).where(eq(consAdjustments.id, id)); await audit(tx, ctx, { entity: "group_accounts", entityId: a.runId, action: "delete", oldValues: { name: a.description, lines: a.lines } }); });
}

export interface GroupLine { code: string; name: string; class: string; parent: string; companies: Record<string, string>; entries: string; total: string }
export interface GroupResult {
  companies: { code: string; name: string }[]; lines: GroupLine[]; profit: string; minorityProfit: string; ownersProfit: string; assets: string; liabilities: string; equity: string; balanced: boolean; missing: string[];
  detail: { code: string; name: string; method: string; ownership: string; goodwill: string; minority: string; translation: string; profit: string; netAssets: string }[]; cash: { label: string; amount: string }[] | null; since: string | null;
}

async function compute(tx: Tx, ctx: Ctx, run: typeof consRuns.$inferSelect): Promise<GroupResult> {
  const accs = new Map((await tx.select().from(accounts).where(eq(accounts.companyId, ctx.companyId))).map((a) => [a.code, a])), info = (code: string) => { const a = accs.get(code); return a ? { name: a.name, class: a.class as string } : SPECIAL[code]; };
  const grid = new Map<string, { parent: Decimal; companies: Record<string, Decimal>; entries: Decimal }>(), row = (code: string) => { let r = grid.get(code); if (!r) grid.set(code, r = { parent: D(0), companies: {}, entries: D(0) }); return r; };
  const entry = (code: string, amount: Decimal) => { const r = row(code); r.entries = r.entries.plus(amount); };
  for (const l of (await trialBalance({ ...ctx, db: tx as Ctx["db"] }, run.fromDate, run.asOf, { beforeClosing: true, broughtForward: "balance_sheet" })).lines) {
    if (!PL.includes(l.class)) { row(l.code).parent = row(l.code).parent.plus(l.closing); continue; }
    row(l.code).parent = row(l.code).parent.plus(D(l.closing).minus(l.opening)); row(RESERVES).parent = row(RESERVES).parent.plus(l.opening); // earlier years' profit is a reserve
  }
  const entities = (await tx.select().from(consEntities).where(and(eq(consEntities.companyId, ctx.companyId), eq(consEntities.isActive, true))).orderBy(asc(consEntities.code))).filter((e) => e.acquiredOn <= run.asOf), packs = await tx.select().from(consPacks).where(eq(consPacks.runId, run.id));
  const detail: GroupResult["detail"] = [], companies: GroupResult["companies"] = []; let minorityProfit = D(0);
  for (const e of entities) {
    const pack = packs.find((p) => p.entityId === e.id); if (!pack) continue;
    const own = D(e.ownership).div(100), rest = D(1).minus(own), acquired = D(e.netAssetsAcquired), cost = D(e.investmentCost), inv = [...accs.values()].find((a) => a.id === e.investmentAccountId)?.code;
    const lines = pack.balances.map((b) => { const code = e.accountMap[b.code] ?? b.code, cls = info(code).class; return { code, cls, amount: round2(D(b.amount).times(cls === "equity" ? pack.equityRate : PL.includes(cls) ? pack.averageRate : pack.closingRate)) }; });
    const translation = sum(lines.map((l) => l.amount)).neg(), profit = sum(lines.filter((l) => PL.includes(l.cls)).map((l) => l.amount)).neg(), netAssets = sum(lines.filter((l) => !PL.includes(l.cls) && l.cls !== "equity").map((l) => l.amount));
    let goodwill = D(0), minority = D(0);
    if (e.method === "equity") {
      const ourProfit = round2(profit.times(own)), since = round2(netAssets.minus(acquired).times(own)); assert(inv, `Set the investment account of ${e.name}.`);
      entry(inv, since); entry(ASSOCIATE_PROFIT, ourProfit.neg()); entry(RESERVES, since.minus(ourProfit).neg());
    } else {
      companies.push({ code: e.code, name: e.name });
      // Only the parent's share capital is the group's, so the subsidiary's own equity is shown within reserves.
      const put = (code: string, amount: Decimal) => { const r = row(code); r.companies[e.code] = (r.companies[e.code] ?? D(0)).plus(amount); };
      for (const l of lines) put(l.cls === "equity" ? RESERVES : l.code, l.amount);
      if (!translation.isZero()) put(TRANSLATION, translation);
      // Acquisition: remove what was bought from reserves, and the investment from the parent.
      goodwill = cost.minus(round2(acquired.times(own))); entry(RESERVES, round2(acquired.times(own))); if (!cost.isZero()) { assert(inv, `Set the investment account of ${e.name}.`); entry(inv, cost.neg()); }
      if (goodwill.gte(0)) entry(GOODWILL, goodwill); else entry(RESERVES, goodwill);
      // Minority: their share of net assets now. This year's part is taken from profit when it is split below.
      minority = round2(netAssets.times(rest)); const theirs = round2(profit.times(rest)), ofTranslation = round2(translation.neg().times(rest)); minorityProfit = minorityProfit.plus(theirs);
      entry(MINORITY, minority.neg()); entry(TRANSLATION, ofTranslation); entry(RESERVES, minority.minus(theirs).minus(ofTranslation));
    }
    detail.push({ code: e.code, name: e.name, method: e.method, ownership: e.ownership, goodwill: goodwill.toFixed(2), minority: minority.toFixed(2), translation: translation.neg().toFixed(2), profit: profit.toFixed(2), netAssets: netAssets.toFixed(2) });
  }
  for (const a of await tx.select().from(consAdjustments).where(eq(consAdjustments.runId, run.id))) for (const l of a.lines) entry(l.code, D(l.amount));
  const lines: GroupLine[] = [...grid.entries()].map(([code, r]) => ({ code, ...info(code), parent: r.parent.toFixed(2), companies: Object.fromEntries(Object.entries(r.companies).map(([k, v]) => [k, v.toFixed(2)])), entries: r.entries.toFixed(2), total: r.parent.plus(sum(Object.values(r.companies))).plus(r.entries).toFixed(2) }))
    .filter((l) => !D(l.total).isZero() || !D(l.parent).isZero() || !D(l.entries).isZero() || Object.values(l.companies).some((v) => !D(v).isZero())).sort((a, b) => a.code.localeCompare(b.code));
  const of = (cs: string[]) => sum(lines.filter((l) => cs.includes(l.class)).map((l) => l.total)), profit = of(PL).neg(), assets = of(["asset"]), liabilities = of(["liability"]).neg(), equity = of(["equity", "system"]).neg().plus(profit.minus(minorityProfit));
  // Cash flow: from the last approved group accounts before this one, by where each balance belongs.
  const [prior] = await tx.select().from(consRuns).where(and(eq(consRuns.companyId, ctx.companyId), eq(consRuns.status, "approved"), lt(consRuns.asOf, run.asOf))).orderBy(desc(consRuns.asOf)).limit(1); let cash: GroupResult["cash"] = null;
  if (prior?.result && prior.asOf < run.fromDate) {
    const old = prior.result as unknown as GroupResult, category = (code: string) => accs.get(code)?.category ?? "", isCash = (c: string) => category(c) === "Cash and bank", group = (l: { code: string; class: string }) => (l.class === "equity" || ["2400", "2410", "2420", "2500", "2510", "2530"].includes(l.code) ? "f" : l.code === GOODWILL || (l.code >= "1500" && l.code < "1800") ? "i" : "o");
    const bs = (r: { lines: GroupLine[] }, g: string) => sum(r.lines.filter((l) => !PL.includes(l.class) && !isCash(l.code) && group(l) === g).map((l) => l.total)), total = (r: { lines: GroupLine[] }) => sum(r.lines.filter((l) => isCash(l.code)).map((l) => l.total));
    // Last year's profit has moved into reserves, and this year's minority share is already inside the minority balance: neither is cash.
    const operating = profit.minus(bs({ lines }, "o").minus(bs(old, "o"))), investing = bs({ lines }, "i").minus(bs(old, "i")).neg(), financing = bs({ lines }, "f").minus(bs(old, "f")).neg().minus(old.ownersProfit).minus(minorityProfit);
    cash = [["Operating activities", operating], ["Investing activities", investing], ["Financing activities", financing], ["Change in cash", operating.plus(investing).plus(financing)], ["Cash at the start", total(old)], ["Cash at the end", total({ lines })]].map(([label, v]) => ({ label: label as string, amount: (v as Decimal).toFixed(2) }));
  }
  return { companies, lines, profit: profit.toFixed(2), minorityProfit: minorityProfit.toFixed(2), ownersProfit: profit.minus(minorityProfit).toFixed(2), assets: assets.toFixed(2), liabilities: liabilities.toFixed(2), equity: equity.toFixed(2), balanced: assets.eq(liabilities.plus(equity)), missing: entities.filter((e) => !packs.some((p) => p.entityId === e.id)).map((e) => e.name), detail, cash, since: cash ? prior.asOf : null };
}

export async function getRun(ctx: Ctx, id: number) {
  const run = await loadRun(ctx.db, ctx, id), packs = await ctx.db.select().from(consPacks).where(eq(consPacks.runId, id)), entries = await ctx.db.select().from(consAdjustments).where(eq(consAdjustments.runId, id)).orderBy(asc(consAdjustments.id));
  // Approved figures are the ones that were approved, whatever has happened in the ledger since.
  return { run, packs, entries, result: run.status === "approved" ? run.result as unknown as GroupResult : await compute(ctx.db, ctx, run) };
}
export const listRuns = (ctx: Ctx) => ctx.db.select().from(consRuns).where(eq(consRuns.companyId, ctx.companyId)).orderBy(desc(consRuns.asOf), desc(consRuns.id));

export async function submitRun(ctx: Ctx, id: number) {
  requirePermission(ctx, "group.manage");
  await inTx(ctx, async (tx) => {
    const r = await loadRun(tx, ctx, id); editable(r); const x = await compute(tx, ctx, r); assert(!x.missing.length, `Trial balances are missing for ${x.missing.join(", ")}.`); assert(x.balanced, "The group balance sheet does not balance. Check the entries.");
    await tx.update(consRuns).set({ status: "submitted" }).where(eq(consRuns.id, id)); await audit(tx, ctx, { entity: "group_accounts", entityId: id, action: "submit", newValues: { number: r.number } });
  });
}
export async function decideRun(ctx: Ctx, id: number, approve: boolean, note?: string) {
  requirePermission(ctx, "group.approve");
  await inTx(ctx, async (tx) => {
    const r = await loadRun(tx, ctx, id); assert(r.status === "submitted", "These group accounts are not waiting for approval."); assert(r.createdBy !== ctx.userId, "You prepared these group accounts, so someone else must approve them.");
    if (!approve) assert(note?.trim(), "Say what needs to change.");
    const result = approve ? await compute(tx, ctx, r) : null;
    await tx.update(consRuns).set(approve ? { status: "approved", result: result as unknown as ConsResult, approvedBy: ctx.userId, approvedAt: new Date() } : { status: "draft" }).where(eq(consRuns.id, id));
    await audit(tx, ctx, { entity: "group_accounts", entityId: id, action: approve ? "approve" : "reject", newValues: { number: r.number, ...(result ? { profit: result.profit, assets: result.assets } : {}) }, reason: note });
    if (!approve) await notifyDeclined(tx, ctx, { to: r.createdBy, what: `Group accounts ${r.number}`, reason: note, href: `/group/${id}` });
  });
}
