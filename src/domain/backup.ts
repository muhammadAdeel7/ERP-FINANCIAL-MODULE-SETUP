/**
 * Backups: whole-database snapshots written as gzipped JSON files (one array of rows per table).
 *
 * Safety nets
 *  - Automatic: one a day, taken at the first sign-in of the day; the newest 14 are kept.
 *  - Manual: "Back up now", kept until deleted.
 *  - Before restore: a restore always takes a fresh backup first, so it can itself be undone.
 * Restore replaces every table in one transaction (all or nothing) and signs everyone out.
 * A backup can only be restored into the same database version it was taken from.
 *
 * Files live in BACKUP_DIR (default ./.data/backups). On hosting with a temporary disk, point it at
 * durable storage or copy the downloads somewhere safe.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import type { DB } from "@/db/client";
import type { Ctx } from "./core/context";
import { DomainError, assert } from "./core/errors";
import { audit } from "./core/audit";
import { requirePermission } from "./core/permissions";

export type BackupKind = "manual" | "automatic" | "before-restore";
const DIR = () => path.resolve(process.env.BACKUP_DIR ?? "./.data/backups");
const KEEP: Record<BackupKind, number> = { automatic: 14, "before-restore": 5, manual: Infinity };
/** Sign-in state is not worth restoring: a restore signs everyone out instead. */
const SKIP = new Set(["sessions", "login_challenges"]);
const NAME_RE = /^asani-(\d{8}-\d{6})-(manual|automatic|before-restore)\.json\.gz$/;

export interface BackupInfo { name: string; kind: BackupKind; createdAt: string; size: number; createdBy: string | null; note: string | null; tables: number; rows: number; dbVersion: number }

const rowsOf = <T,>(res: unknown): T[] => (Array.isArray(res) ? res : (res as { rows: T[] }).rows) as T[];
const ident = (t: string) => { assert(/^[a-z_][a-z0-9_]*$/.test(t), "Bad table name."); return sql.raw(`"${t}"`); };

async function tables(db: DB) {
  return rowsOf<{ table_name: string }>(await db.execute(sql`select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by table_name`))
    .map((r) => r.table_name);
}

async function dbVersion(db: DB) {
  const r = rowsOf<{ n: number }>(await db.execute(sql`select count(*)::int as n from drizzle.__drizzle_migrations`));
  return Number(r[0]?.n ?? 0);
}

/** Parents before children, so inserts never break a foreign key. */
async function insertOrder(db: DB, names: string[]) {
  const deps = rowsOf<{ child: string; parent: string }>(await db.execute(sql`
    select c.relname as child, p.relname as parent from pg_constraint k
    join pg_class c on c.oid = k.conrelid join pg_class p on p.oid = k.confrelid
    join pg_namespace n on n.oid = c.relnamespace where k.contype = 'f' and n.nspname = 'public'`));
  const parents = new Map(names.map((t) => [t, new Set<string>()]));
  for (const d of deps) if (d.child !== d.parent && parents.has(d.child)) parents.get(d.child)!.add(d.parent);
  const out: string[] = [], done = new Set<string>();
  const visit = (t: string, stack: Set<string>) => {
    if (done.has(t) || stack.has(t)) return;
    stack.add(t);
    for (const p of parents.get(t) ?? []) visit(p, stack);
    done.add(t); out.push(t);
  };
  for (const t of names) visit(t, new Set());
  return out;
}

async function meta(file: string): Promise<BackupInfo | null> {
  const name = path.basename(file);
  const m = NAME_RE.exec(name);
  if (!m) return null;
  const st = await fs.stat(file);
  let side: Partial<BackupInfo> = {};
  try { side = JSON.parse(await fs.readFile(file.replace(/\.json\.gz$/, ".meta.json"), "utf8")); } catch { /* older file without sidecar */ }
  const d = m[1];
  return {
    name, kind: m[2] as BackupKind, size: st.size, createdBy: side.createdBy ?? null, note: side.note ?? null, tables: side.tables ?? 0, rows: side.rows ?? 0, dbVersion: side.dbVersion ?? 0,
    createdAt: side.createdAt ?? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}T${d.slice(9, 11)}:${d.slice(11, 13)}:${d.slice(13, 15)}Z`,
  };
}

export async function listBackups(): Promise<BackupInfo[]> {
  await fs.mkdir(DIR(), { recursive: true });
  const files = (await fs.readdir(DIR())).filter((f) => NAME_RE.test(f));
  const infos = (await Promise.all(files.map((f) => meta(path.join(DIR(), f))))).filter((x): x is BackupInfo => !!x);
  return infos.sort((a, b) => b.name.localeCompare(a.name));
}

async function prune(kind: BackupKind) {
  const keep = KEEP[kind];
  if (!Number.isFinite(keep)) return;
  const old = (await listBackups()).filter((b) => b.kind === kind).slice(keep);
  for (const b of old) {
    await fs.rm(path.join(DIR(), b.name), { force: true });
    await fs.rm(path.join(DIR(), b.name.replace(/\.json\.gz$/, ".meta.json")), { force: true });
  }
}

/** Write a snapshot. Used by the Backups page, the daily automatic run and before every restore. */
export async function writeBackup(db: DB, opts: { kind: BackupKind; createdBy?: string | null; note?: string | null }) {
  const names = (await tables(db)).filter((t) => !SKIP.has(t));
  const data: Record<string, unknown[]> = {};
  let rows = 0;
  for (const t of names) {
    const r = rowsOf<{ rows: unknown[] }>(await db.execute(sql`select coalesce(json_agg(x), '[]'::json) as rows from ${ident(t)} x`));
    const list = (typeof r[0].rows === "string" ? JSON.parse(r[0].rows as unknown as string) : r[0].rows) as unknown[];
    data[t] = list; rows += list.length;
  }
  const createdAt = new Date();
  const version = await dbVersion(db);
  const body = gzipSync(Buffer.from(JSON.stringify({ format: "asani-erp-backup", version: 1, dbVersion: version, createdAt: createdAt.toISOString(), tables: data })));
  const stamp = createdAt.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
  await fs.mkdir(DIR(), { recursive: true });
  let name = `asani-${stamp}-${opts.kind}.json.gz`;
  for (let i = 1; await fs.stat(path.join(DIR(), name)).then(() => true, () => false); i++) {
    const sec = String((Number(stamp.slice(13, 15)) + i) % 60).padStart(2, "0");
    name = `asani-${stamp.slice(0, 13)}${sec}-${opts.kind}.json.gz`;
  }
  await fs.writeFile(path.join(DIR(), name), body);
  const info = { createdAt: createdAt.toISOString(), createdBy: opts.createdBy ?? null, note: opts.note ?? null, tables: names.length, rows, dbVersion: version,
    sha256: createHash("sha256").update(body).digest("hex") };
  await fs.writeFile(path.join(DIR(), name.replace(/\.json\.gz$/, ".meta.json")), JSON.stringify(info, null, 2));
  await prune(opts.kind);
  return name;
}

export async function createBackup(ctx: Ctx, note: string | null, who: string) {
  requirePermission(ctx, "backup.manage");
  const name = await writeBackup(ctx.db, { kind: "manual", createdBy: who, note: note?.trim() || null });
  await audit(ctx.db, ctx, { entity: "backup", action: "create", newValues: { name } });
  return name;
}

/** Take the day's automatic backup if the newest one is more than 20 hours old. Never throws. */
export async function ensureDailyBackup(db: DB) {
  try {
    const last = (await listBackups()).find((b) => b.kind === "automatic");
    if (last && Date.now() - Date.parse(last.createdAt) < 20 * 3600_000) return null;
    return await writeBackup(db, { kind: "automatic", createdBy: "System (daily)" });
  } catch (e) {
    console.error("Automatic backup failed", e);
    return null;
  }
}

export function backupPath(name: string) {
  if (!NAME_RE.test(name)) throw new DomainError("Backup not found.", "not_found");
  return path.join(DIR(), name);
}

export async function deleteBackup(ctx: Ctx, name: string) {
  requirePermission(ctx, "backup.manage");
  const file = backupPath(name);
  assert(!name.includes("-automatic") || (await listBackups()).filter((b) => b.kind === "automatic").length > 1, "Keep at least one automatic backup.");
  await fs.rm(file);
  await fs.rm(file.replace(/\.json\.gz$/, ".meta.json"), { force: true });
  await audit(ctx.db, ctx, { entity: "backup", action: "delete", newValues: { name } });
}

/** Replace the whole database with a backup. Takes a safety backup first. */
export async function restoreBackup(ctx: Ctx, name: string, confirm: string, who: string) {
  requirePermission(ctx, "backup.manage");
  assert(confirm.trim().toUpperCase() === "RESTORE", "Type RESTORE to confirm.");
  const file = backupPath(name);
  const doc = JSON.parse(gunzipSync(await fs.readFile(file)).toString("utf8")) as { format: string; dbVersion: number; tables: Record<string, unknown[]>; createdAt: string };
  assert(doc.format === "asani-erp-backup", "This file is not an asani.io backup.");
  const current = await dbVersion(ctx.db);
  assert(doc.dbVersion === current, `This backup was taken from database version ${doc.dbVersion}; the system is now at version ${current}, so it cannot be restored safely.`);
  const safety = await writeBackup(ctx.db, { kind: "before-restore", createdBy: who, note: `Taken automatically before restoring ${name}` });

  const all = await tables(ctx.db);
  const order = await insertOrder(ctx.db, all.filter((t) => !SKIP.has(t)));
  const serials = rowsOf<{ table_name: string; column_name: string }>(await ctx.db.execute(sql`
    select table_name, column_name from information_schema.columns where table_schema = 'public' and column_default like 'nextval(%'`));
  await ctx.db.transaction(async (tx) => {
    await tx.execute(sql`truncate ${sql.join(all.map(ident), sql`, `)} restart identity cascade`);
    // The integrity triggers (e.g. "no new lines on a posted journal") would reject re-inserting history
    // that was valid when written. Switch them off inside this transaction only; foreign keys stay on.
    for (const t of order) await tx.execute(sql`alter table ${ident(t)} disable trigger user`);
    for (const t of order) {
      const rows = doc.tables[t];
      if (!rows?.length) continue;
      await tx.execute(sql`insert into ${ident(t)} select * from json_populate_recordset(null::${ident(t)}, ${JSON.stringify(rows)}::json)`);
    }
    for (const s of serials) {
      await tx.execute(sql`select setval(pg_get_serial_sequence(${`"${s.table_name}"`}, ${s.column_name}),
        coalesce((select max(${sql.raw(`"${s.column_name}"`)}) from ${ident(s.table_name)}), 0) + 1, false)`);
    }
    for (const t of order) await tx.execute(sql`alter table ${ident(t)} enable trigger user`);
  });
  try {
    await audit(ctx.db, ctx, { entity: "backup", action: "restore", newValues: { name, backupTakenAt: doc.createdAt, safetyBackup: safety } });
  } catch { /* the restoring user may not exist in an older backup */ }
  return { safety };
}
