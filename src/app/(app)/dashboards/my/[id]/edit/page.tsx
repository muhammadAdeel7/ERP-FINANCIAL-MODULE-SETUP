import { notFound } from "next/navigation";
import { getCtx } from "@/lib/session";
import { boardPeople, getBoard } from "@/domain/dashboards";
import { segmentsFor } from "../../../board-view";
import { Editor } from "../../editor";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await getCtx(), b = await getBoard(ctx, Number((await params).id) || 0); if (!b) notFound();
  return <Editor segments={await segmentsFor(ctx)} people={(await boardPeople(ctx)).filter((p) => p.id !== b.createdBy)} start={{ id: b.id, name: b.name, about: b.about, everyone: b.everyone, sharedWith: b.sharedWith, definition: b.definition }} />;
}
