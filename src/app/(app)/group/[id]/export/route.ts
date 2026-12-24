import { getCtx } from "@/lib/session";
import { csvResponse } from "@/lib/csv";
import { DomainError } from "@/domain/core/errors";
import { getRun } from "@/domain/consolidation";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getCtx();
  try {
    const { run, result: r } = await getRun(ctx, Number((await params).id) || 0);
    return csvResponse(r.lines.map((l) => ({ code: l.code, account: l.name, class: l.class, parent: l.parent, ...Object.fromEntries(r.companies.map((c) => [c.code, l.companies[c.code] ?? "0.00"])), groupEntries: l.entries, group: l.total })), `group-${run.number}`);
  } catch (e) { if (e instanceof DomainError) return new Response(e.message, { status: 404 }); throw e; }
}
