import { forbidden } from "next/navigation";
import { getCtx } from "@/lib/session";
import { KINDS, isKind, listDocuments, loadDocument } from "@/domain/documents";
import { canOpen } from "@/lib/responsibilities";
import { PrintDocument } from "@/components/print-doc";
import { PrintBar } from "../bar";

const LIMIT = 100;

export default async function PrintBatch({ searchParams }: { searchParams: Promise<{ kind?: string; from?: string; to?: string; party?: string }> }) {
  const sp = await searchParams;
  const ctx = await getCtx();
  const kind = sp.kind && isKind(sp.kind) ? sp.kind : undefined;
  if (kind && !canOpen(KINDS[kind].module, ctx.responsibilities, ctx.role)) forbidden();
  const rows = (await listDocuments(ctx, { kind, from: sp.from, to: sp.to, partyId: sp.party ? Number(sp.party) : undefined }))
    .filter((r) => canOpen(KINDS[r.kind].module, ctx.responsibilities, ctx.role)).slice(0, LIMIT).reverse();
  // One at a time: hundreds of parallel loads overflow the embedded database's queue.
  const docs = [];
  for (const r of rows) { const d = await loadDocument(ctx, r.kind, r.id, { from: sp.from, to: sp.to }); if (d) docs.push(d); }
  const qs = new URLSearchParams(Object.entries(sp).filter(([, v]) => v) as [string, string][]).toString();
  return (<>
    <PrintBar label={`${docs.length} document(s)${kind ? `: ${KINDS[kind].plural}` : ""}${rows.length === LIMIT ? ` (first ${LIMIT}; narrow the dates for more)` : ""}`} back={`/documents?${qs}`} />
    {docs.length === 0 ? <p className="p-8 text-center">No documents for this selection.</p> : docs.map((d) => <PrintDocument key={`${d.kind}-${d.number}`} doc={d} />)}
  </>);
}
