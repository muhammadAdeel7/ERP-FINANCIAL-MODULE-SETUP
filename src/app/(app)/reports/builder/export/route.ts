import { getCtx } from "@/lib/session";
import { csvResponse } from "@/lib/csv";
import { DomainError } from "@/domain/core/errors";
import { cleanDef, runReport } from "@/domain/report-builder";

export async function GET(req: Request) {
  const ctx = await getCtx(), q = Object.fromEntries(new URL(req.url).searchParams);
  try { const r = await runReport(ctx, cleanDef(q), q.from ?? "", q.to ?? ""); return csvResponse(r.rows.map((x) => ({ [r.rowLabel]: x.name, ...Object.fromEntries(r.cols.map((c, i) => [c, x.values[i]])), ...(r.cols.length > 1 ? { Total: x.total } : {}) })), "report"); }
  catch (e) { if (e instanceof DomainError) return new Response(e.message, { status: 400 }); throw e; }
}
