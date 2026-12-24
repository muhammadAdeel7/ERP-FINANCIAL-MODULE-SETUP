import Link from "next/link";
import { getCtx } from "@/lib/session";
import { listBackups, type BackupKind } from "@/domain/backup";
import { Badge, Card, EmptyRow, Notice, PageHeader } from "@/components/ui";
import { ActionButton } from "@/components/client";
import { createBackupAction, deleteBackupAction, restoreBackupAction } from "@/app/actions";

const KIND: Record<BackupKind, { label: string; tone: "info" | "neutral" | "warn" }> = {
  manual: { label: "Manual", tone: "info" }, automatic: { label: "Daily", tone: "neutral" }, "before-restore": { label: "Before restore", tone: "warn" },
};
const size = (b: number) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Karachi" });

export default async function Backups() {
  await getCtx();
  const list = await listBackups();
  const lastDaily = list.find((b) => b.kind === "automatic");
  return (
    <>
      <PageHeader title="Backups and restore" subtitle="Copies of the whole database. Take one before risky work; restore one to undo it."
        actions={<ActionButton action={createBackupAction} prompt="Note for this backup (optional), e.g. &quot;Before year-end adjustments&quot;:" variant="primary">Back up now</ActionButton>} />
      <div className="mb-4 grid grid-cols-1 gap-3 md:grid-cols-3">
        <Card title="Daily backup"><p className="px-4 py-3 text-[13px]">{lastDaily ? <>Last taken {when(lastDaily.createdAt)}. The newest 14 are kept.</> : "None yet. One is taken at the first sign-in each day."}</p></Card>
        <Card title="Before every restore"><p className="px-4 py-3 text-[13px]">A restore first backs up the current data, so you can go back if you picked the wrong copy.</p></Card>
        <Card title="Record history"><p className="px-4 py-3 text-[13px]">Every change to every record is kept with who, when and the old and new values. See <Link className="link" href="/audit">Change history</Link>, or the History section on each document.</p></Card>
      </div>
      <div className="mb-4"><Notice>Restoring replaces all data with the copy you choose and signs everyone out. Work entered after that copy was taken is removed (it stays in the automatic &quot;Before restore&quot; backup).</Notice></div>
      <Card title={`Backups (${list.length})`}>
        <table className="table">
          <thead><tr><th>Taken</th><th>Type</th><th>By</th><th>Note</th><th className="num">Records</th><th className="num">Size</th><th className="text-right">Actions</th></tr></thead>
          <tbody>
            {list.length === 0 && <EmptyRow cols={7}>No backups yet. Use Back up now to take the first one.</EmptyRow>}
            {list.map((b) => (
              <tr key={b.name}>
                <td className="whitespace-nowrap font-medium">{when(b.createdAt)}</td>
                <td><Badge tone={KIND[b.kind].tone}>{KIND[b.kind].label}</Badge></td>
                <td>{b.createdBy ?? "—"}</td>
                <td className="max-w-[280px] text-muted">{b.note ?? ""}</td>
                <td className="num">{b.rows.toLocaleString("en-PK")}</td>
                <td className="num">{size(b.size)}</td>
                <td className="whitespace-nowrap text-right">
                  <span className="inline-flex gap-2">
                    <a className="btn" href={`/setup/backups/file/${b.name}`} download>Download</a>
                    <ActionButton action={restoreBackupAction.bind(null, b.name)} variant="danger" redirectTo="/login?restored=1"
                      prompt={`Restore the backup from ${when(b.createdAt)}? All current data will be replaced and everyone signed out. Type RESTORE to continue.`}>Restore</ActionButton>
                    {b.kind !== "automatic" && <ActionButton action={deleteBackupAction.bind(null, b.name)} confirm="Delete this backup file? This cannot be undone.">Delete</ActionButton>}
                  </span>
                </td>
              </tr>))}
          </tbody>
        </table>
      </Card>
    </>
  );
}
