import { notFound } from "next/navigation";
import { getCtx } from "@/lib/session";
import { KINDS, isKind, loadDocument } from "@/domain/documents";
import { PrintDocument } from "@/components/print-doc";
import { PrintBar } from "../../bar";

export async function generateMetadata({ params }: { params: Promise<{ kind: string; id: string }> }) {
  const { kind } = await params;
  return { title: isKind(kind) ? KINDS[kind].label : "Document" };
}

export default async function PrintOne({ params, searchParams }: { params: Promise<{ kind: string; id: string }>; searchParams: Promise<{ from?: string; to?: string }> }) {
  const { kind, id } = await params;
  if (!isKind(kind)) notFound();
  const ctx = await getCtx();
  const doc = await loadDocument(ctx, kind, Number(id), await searchParams);
  if (!doc) notFound();
  return (<>
    <PrintBar label={`${doc.title} ${doc.number}`} back="/documents" />
    <PrintDocument doc={doc} />
  </>);
}
