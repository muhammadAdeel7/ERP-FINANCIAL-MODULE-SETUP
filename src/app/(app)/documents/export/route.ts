/** The documents register as CSV: one row per document for the current filter. */
import { getCtx } from "@/lib/session";
import { KINDS, isKind, listDocuments, type DocKind } from "@/domain/documents";
import { canOpen } from "@/lib/responsibilities";

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const ctx = await getCtx();
  const k = q.get("kind");
  const rows = (await listDocuments(ctx, { kind: k && isKind(k) ? k : undefined, from: q.get("from") || undefined, to: q.get("to") || undefined,
    partyId: q.get("party") ? Number(q.get("party")) : undefined, includeDrafts: q.get("drafts") === "1" }))
    .filter((r) => canOpen(KINDS[r.kind as DocKind].module, ctx.responsibilities, ctx.role));
  const esc = (v: unknown) => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const lines = [["Type", "Number", "Date", "Customer / supplier", "Details", "Amount", "Status"].join(","),
    ...rows.map((r) => [KINDS[r.kind].label, r.number, r.date, r.party, r.extra, r.amount, r.status].map(esc).join(","))];
  return new Response("\uFEFF" + lines.join("\r\n"), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="documents-register.csv"` } });
}
