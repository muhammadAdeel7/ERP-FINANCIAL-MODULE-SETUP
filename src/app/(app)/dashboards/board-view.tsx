import type { ReactNode } from "react";
import type { getCtx } from "@/lib/session";
import { formLookups } from "@/lib/lookups";
import { canOpen } from "@/lib/responsibilities";
import { FIGURES, FILTERS, PERIODS, type BoardDef, type Filters, type Period } from "@/lib/board-fields";
import { runBoard } from "@/domain/dashboards";
import { FilterBar, type Segments } from "./filter-bar";
import { GRID, SPAN, WidgetCard } from "./widget";

export type Query = Promise<Record<string, string | string[] | undefined>>;
export async function segmentsFor(ctx: Awaited<ReturnType<typeof getCtx>>): Promise<Segments> { const l = await formLookups(ctx); return { departmentId: l.departments, locationId: l.locations, projectId: l.projects }; }

/** A whole dashboard: its name, the filters and every item. */
export async function BoardView({ ctx, name, about, def, query, actions }: { ctx: Awaited<ReturnType<typeof getCtx>>; name: string; about?: string; def: BoardDef; query: Query; actions?: ReactNode }) {
  const sp = await query, segments = await segmentsFor(ctx), filters: Filters = { ...def.filters };
  const period = typeof sp.period === "string" && Object.hasOwn(PERIODS, sp.period) ? sp.period as Period : def.period;
  for (const [k] of FILTERS) { const v = sp[k]; if (v === "all") filters[k] = null; else if (segments[k].some((s) => String(s.id) === v)) filters[k] = Number(v); }
  const results = await runBoard(ctx, { ...def, period, filters }), shown = (p: Period, f: Filters) => ({ period: p as string, ...Object.fromEntries(FILTERS.map(([k]) => [k, f[k] ? String(f[k]) : "all"])) });
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0"><h2 className="text-[17px] font-semibold text-navy">{name}</h2>{about && <p className="text-[13px] text-muted">{about}</p>}</div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      <div className="mb-4"><FilterBar value={shown(period, filters)} usual={shown(def.period, def.filters)} segments={segments} /></div>
      <div className={GRID}>
        {def.widgets.map((w) => { const href = w.chart === "number" ? FIGURES[w.figures[0]].href : undefined; return <div key={w.id} className={`min-w-0 ${SPAN[w.size]}`}><WidgetCard widget={w} result={results[w.id]} href={href && canOpen(href.split("?")[0], ctx.responsibilities, ctx.role) ? href : undefined} /></div>; })}
      </div>
    </>
  );
}
