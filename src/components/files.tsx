import type { Ctx } from "@/domain/core/context";
import { ACCEPT, listAttachments, type Attachable } from "@/domain/attachments";
import { addFileAction, removeFileAction } from "@/app/enterprise-actions";
import { ActionButton } from "./client";
import { FileButton } from "./fields";
import { Card, fmtDate } from "./ui";

/** Files kept with a record: supplier invoices, contracts, approvals. */
export async function Files({ ctx, entity, id }: { ctx: Ctx; entity: Attachable; id: number }) {
  const files = await listAttachments(ctx, entity, id), edit = ctx.role !== "viewer";
  return <Card className="mt-4" title="Files" actions={edit && <FileButton accept={ACCEPT} upload={addFileAction.bind(null, entity, id)} />}>
    {files.length === 0 ? <p className="px-4 py-3 text-[13px] text-muted">No files yet. PDF, image, Excel, Word, CSV or text, up to 5 MB each.</p>
      : <table className="table"><tbody>{files.map((f) => <tr key={f.id}><td><a className="link" href={`/files/${f.id}`}>{f.fileName}</a></td><td className="text-muted">{Math.max(1, Math.round(f.size / 1024))} KB</td><td className="text-muted">Added by {f.by}, {fmtDate(f.at)}</td>
        <td className="text-right">{edit && (f.uploadedBy === ctx.userId || ctx.role === "admin") && <ActionButton variant="danger" confirm={`Remove "${f.fileName}"? This cannot be undone.`} action={removeFileAction.bind(null, f.id)}>Remove</ActionButton>}</td></tr>)}</tbody></table>}
  </Card>;
}
