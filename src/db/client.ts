/**
 * Database access. Uses a real PostgreSQL server when DATABASE_URL is set, otherwise an embedded
 * PGlite (Postgres compiled to WASM) stored in ./.data/pglite — same SQL, same NUMERIC semantics,
 * zero install for local development.
 */
import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema";

export type DB = PgDatabase<PgQueryResultHKT, typeof schema>;
/** A database handle or an open transaction: domain services accept either. */
export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0] | DB;

import path from "node:path";

// Resolved from the project root so it works both from scripts and inside the Next.js server bundle.
const MIGRATIONS = path.join(process.cwd(), "drizzle");

export async function createDb(opts: { url?: string; dataDir?: string; migrate?: boolean } = {}): Promise<DB> {
  const url = opts.url ?? process.env.DATABASE_URL;
  if (url) {
    const { default: postgres } = await import("postgres");
    const { drizzle } = await import("drizzle-orm/postgres-js");
    const db = drizzle(postgres(url, { max: 10 }), { schema }) as unknown as DB;
    if (opts.migrate) {
      const { migrate } = await import("drizzle-orm/postgres-js/migrator");
      await migrate(db as never, { migrationsFolder: MIGRATIONS });
    }
    return db;
  }
  // dataDir "memory://" gives a throwaway in-memory database (used by tests).
  const dir = opts.dataDir ?? process.env.PGLITE_DIR ?? "./.data/pglite";
  if (!dir.startsWith("memory://")) (await import("node:fs")).mkdirSync(dir, { recursive: true });
  const client = new PGlite(dir);
  const db = drizzlePglite(client, { schema });
  if (opts.migrate) await migratePglite(db, { migrationsFolder: MIGRATIONS });
  return db as unknown as DB;
}

const g = globalThis as unknown as { __erpDb?: Promise<DB> };

/** Shared app-wide handle (survives Next.js hot reloads). */
export function getDb(): Promise<DB> {
  g.__erpDb ??= createDb({ migrate: true });
  return g.__erpDb;
}
