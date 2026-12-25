import Link from "next/link";
import { notFound } from "next/navigation";
import { getCtx } from "@/lib/session";
import { getBoard } from "@/domain/dashboards";
import { BoardView, type Query } from "../../board-view";

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Query }) {
  const ctx = await getCtx(), b = await getBoard(ctx, Number((await params).id) || 0); if (!b) notFound();
  return <BoardView ctx={ctx} name={b.name} about={b.about || (b.mine ? undefined : `Made by ${b.by}`)} def={b.definition} query={searchParams} actions={<><Link href={`/dashboards/my/new?from=${b.id}`} className="btn">Copy</Link><Link href={`/dashboards/my/${b.id}/edit`} className="btn btn-primary">Change</Link></>} />;
}
