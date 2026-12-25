import { notFound } from "next/navigation";
import { getCtx } from "@/lib/session";
import { READY, cleanBoard, isReady } from "@/lib/board-fields";
import { boardPeople, getBoard } from "@/domain/dashboards";
import { segmentsFor, type Query } from "../../board-view";
import { Editor } from "../editor";

export default async function NewDashboard({ searchParams }: { searchParams: Query }) {
  const ctx = await getCtx(), { from } = await searchParams, key = typeof from === "string" ? from : "";
  const source = !key ? null : isReady(key) ? READY[key] : await getBoard(ctx, Number(key) || 0).then((b) => b && { name: b.name, about: b.about, def: b.definition });
  if (key && !source) notFound();
  return <Editor segments={await segmentsFor(ctx)} people={await boardPeople(ctx)} start={{ id: null, name: source ? `My ${source.name.replace(/^My /, "")}` : "", about: source?.about ?? "", everyone: false, sharedWith: [], definition: source?.def ?? cleanBoard({}) }} />;
}
