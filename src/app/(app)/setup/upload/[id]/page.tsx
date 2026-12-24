/** One upload: every record it added, with its state now. */
import Link from "next/link";
import { notFound } from "next/navigation";
import { postUploadAction } from "@/app/upload-actions";
import { ActionButton } from "@/components/client";
import { Tbl } from "@/components/kit";
import { Badge, Card, Money, Notice, PageHeader, Status, fmtDate } from "@/components/ui";
import { DomainError } from "@/domain/core/errors";
import { uploadRecords } from "@/domain/upload/records";
import { getCtx } from "@/lib/session";

export default async function UploadPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id); if (!Number.isInteger(id) || id < 1) notFound();
  const u = await uploadRecords(await getCtx(), id).catch((e) => { if (e instanceof DomainError) return null; throw e; }); if (!u) notFound();
  const posted = u.states.find(([s]) => s === "posted")?.[1] ?? 0, ledger = ["journals", "invoices", "bills"].includes(u.kind);
  return (<>
    <PageHeader title={`Uploaded ${u.label.toLowerCase()}`} subtitle={`${u.file}, ${fmtDate(u.at)}, by ${u.by}`}
      actions={<><Link className="btn" href="/setup/upload">All uploads</Link>{u.waiting > 0 && <ActionButton action={postUploadAction.bind(null, id)} variant="primary" confirm={`Post ${u.waiting} ${u.waiting === 1 ? u.one : u.many} to the ledger now?`}>Post all to ledger</ActionButton>}</>} />
    <div className="mb-4">{u.undoneAt ? <Notice>This upload was undone on {fmtDate(u.undoneAt)}.</Notice>
      : !ledger ? <Notice tone="good">{u.rows.length} of {u.added} {u.many} from this file are in the system.</Notice>
      : u.waiting > 0 ? <Notice>{posted} of {u.added} are posted. {u.waiting} are saved but not in the ledger yet, so reports do not show them.</Notice>
      : <Notice tone="good">{posted} of {u.added} are posted and show in the ledger and reports.</Notice>}</div>
    <Card className="!rounded-3xl overflow-hidden"><Tbl head={["Number", "Date", "Details", "#Amount", "Status"]} empty="None of these records are in the system any more."
      rows={u.rows.map((r) => [r.href ? <Link key="n" className="link code" href={r.href}>{r.number}</Link> : r.number, r.date ? fmtDate(r.date) : "", r.name, r.amount ? <Money key="a" value={r.amount} /> : "", r.status ? <Status key="s" value={r.status} /> : <Badge key="s" tone="good">added</Badge>])} /></Card>
  </>);
}
