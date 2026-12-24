/** Download a file kept with a record. Open to whoever may open that kind of record. */
import { getCtx } from "@/lib/session";
import { getAttachment, pageOf } from "@/domain/attachments";
import { canOpen } from "@/lib/responsibilities";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getCtx(), a = await getAttachment(ctx, Number((await params).id) || 0);
  const page = a && (await pageOf(ctx, a.entity, a.entityId));
  if (!page || !canOpen(page, ctx.responsibilities, ctx.role)) return new Response("File not found", { status: 404 });
  return new Response(new Uint8Array(Buffer.from(a.data, "base64")), { headers: { "content-type": a.mimeType, "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(a.fileName)}`, "x-content-type-options": "nosniff", "cache-control": "private, no-store" } });
}
