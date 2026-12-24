/** Uploads made before, with the state of their records now. On the Upload data page and in the side panel. */
import Link from "next/link";
import { postUploadAction, undoUploadAction } from "@/app/upload-actions";
import { ActionButton } from "./client";
import { Tbl } from "./kit";
import { Badge, Card, fmtDate } from "./ui";

export type PastUpload = { id: number; label: string; file: string; added: number; at: Date; by: string; undoneAt: Date | null; canUndo: boolean; states: [string, number][]; waiting: number };

/** `narrow` leaves out what the side panel already says or has no room for. */
export function PastUploads({ rows, narrow = false }: { rows: PastUpload[]; narrow?: boolean }) {
  const n = (x: number) => x.toLocaleString("en"), head = narrow ? ["Date", "File", "#Added", "Status now", ""] : ["Date", "What", "File", "#Added", "Status now", "By", ""];
  return <Card className="!rounded-3xl overflow-hidden" title="Past uploads"><Tbl head={head} empty="Nothing has been uploaded yet."
    rows={rows.map((u) => {
      const cells = {
        date: fmtDate(u.at), file: <Link key="f" className="link" href={`/setup/upload/${u.id}`}>{u.file}</Link>, added: n(u.added),
        state: u.undoneAt ? <Badge key="s">undone {fmtDate(u.undoneAt)}</Badge> : <span key="s" className="flex flex-wrap gap-1">{u.states.map(([s, x]) => <Badge key={s} tone={s === "posted" ? "good" : "neutral"}>{n(x)} {s.replace(/_/g, " ")}</Badge>)}{!u.states.length && <Badge tone="good">added</Badge>}</span>,
        acts: <span key="u" className="flex items-center justify-end gap-2 whitespace-nowrap">
          {u.waiting > 0 && <ActionButton action={postUploadAction.bind(null, u.id)} variant="primary" confirm={`Post ${n(u.waiting)} to the ledger now?`}>Post all</ActionButton>}<Link className="btn" href={`/setup/upload/${u.id}`}>View</Link>
          {u.canUndo && <ActionButton action={undoUploadAction.bind(null, u.id)} confirm={`Undo this upload? The ${n(u.added)} record(s) it added will be deleted, cancelled or, if already posted, reversed.`}>Undo</ActionButton>}</span>,
      };
      return narrow ? [cells.date, cells.file, cells.added, cells.state, cells.acts] : [cells.date, u.label, cells.file, cells.added, cells.state, u.by, cells.acts];
    })} /></Card>;
}
