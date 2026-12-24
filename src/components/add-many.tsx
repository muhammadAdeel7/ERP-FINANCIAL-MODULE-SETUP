import { kindDef, mayUpload } from "@/domain/upload/catalog";
import { listUploads } from "@/domain/upload";
import { getCtx } from "@/lib/session";
import { UploadPanel } from "./upload-panel";

/** The + that uploads many of one kind. Shown only to people who may add them. */
export async function AddMany({ kind }: { kind: string }) {
  const def = kindDef(kind), ctx = await getCtx();
  return def && mayUpload(ctx, def) ? <UploadPanel kinds={[{ key: kind, def }]} past={await listUploads(ctx, 5, kind)} /> : null;
}
