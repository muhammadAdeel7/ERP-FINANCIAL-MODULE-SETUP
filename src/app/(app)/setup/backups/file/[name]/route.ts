/** Download a backup file (administrators only; checked by getCtx and the Backups menu entry). */
import fs from "node:fs/promises";
import { getCtx } from "@/lib/session";
import { requirePermission } from "@/domain/core/permissions";
import { backupPath } from "@/domain/backup";

export async function GET(_req: Request, { params }: { params: Promise<{ name: string }> }) {
  const ctx = await getCtx();
  requirePermission(ctx, "backup.manage");
  const { name } = await params;
  let body: Buffer;
  try { body = await fs.readFile(backupPath(name)); } catch { return new Response("Backup not found", { status: 404 }); }
  return new Response(new Uint8Array(body), { headers: { "content-type": "application/gzip", "content-disposition": `attachment; filename="${name}"` } });
}
