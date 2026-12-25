import Link from "next/link";
import { getCtx } from "@/lib/session";
import { FIGURES, GROUPS, READY, SPLITS, figuresIn } from "@/lib/board-fields";
import { listBoards } from "@/domain/dashboards";
import { deleteBoardAction } from "@/app/module-actions";
import { ActionButton } from "@/components/client";
import { Icon } from "@/components/icons";
import { Badge, Card, fmtDate } from "@/components/ui";

const START = [["empty", "Start empty", "Choose every figure and chart yourself."], ["business", "Start from the business overview", READY.business.about], ["finance", "Start from the finance overview", READY.finance.about]] as const;

export default async function MyDashboards() {
  const ctx = await getCtx(), boards = await listBoards(ctx);
  return (
    <div className="space-y-6">
      <section>
        <h2 className="mb-2 text-[15px] font-semibold text-navy">Make a dashboard</h2>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {START.map(([k, title, text]) => <Link key={k} href={`/dashboards/my/new${k === "empty" ? "" : `?from=${k}`}`} className="card flex items-start gap-3 !rounded-3xl p-4 transition-colors duration-200 hover:bg-hover">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-brand-soft text-navy"><Icon name={k === "empty" ? "plus" : k === "business" ? "chart" : "scale"} size={19} /></span>
            <span><span className="block text-[14px] font-semibold text-navy">{title}</span><span className="mt-0.5 block text-[12.5px] text-muted">{text}</span></span></Link>)}
        </div>
      </section>
      <section>
        <h2 className="mb-2 text-[15px] font-semibold text-navy">Saved dashboards</h2>
        {boards.length === 0 ? <div className="card px-4 py-8 text-center text-[13px] text-muted">None yet. The ones you make, and the ones shared with you, appear here.</div>
          : <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {boards.map((b) => <div key={b.id} className="card flex flex-col gap-3 !rounded-3xl p-4">
              <div className="min-w-0"><Link href={`/dashboards/my/${b.id}`} className="link text-[15px] font-semibold">{b.name}</Link>{b.about && <p className="mt-0.5 text-[12.5px] text-muted">{b.about}</p>}</div>
              <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted"><Badge tone={b.everyone || b.sharedWith.length ? "info" : "neutral"}>{b.everyone ? "Administrators and accountants" : b.sharedWith.length ? `Shared with ${b.sharedWith.length}` : "Only me"}</Badge><span>{b.mine ? "Made by you" : `Made by ${b.by}`}</span><span>Changed {fmtDate(b.updatedAt)}</span></div>
              <div className="flex flex-wrap items-center gap-2"><Link href={`/dashboards/my/${b.id}`} className="btn btn-primary">Open</Link><Link href={`/dashboards/my/${b.id}/edit`} className="btn">Change</Link><Link href={`/dashboards/my/new?from=${b.id}`} className="btn">Copy</Link>
                {b.canDelete && <ActionButton variant="danger" action={deleteBoardAction.bind(null, b.id)} confirm={`Delete the dashboard "${b.name}"? The figures behind it are not touched.`}>Delete</ActionButton>}</div>
            </div>)}
          </div>}
      </section>
      <details className="card !rounded-3xl">
        <summary className="cursor-pointer px-4 py-3 text-[14px] font-semibold text-navy">How the figures connect</summary>
        <p className="px-4 pb-3 text-[13px] text-muted">Every figure comes from posted entries. Some are worked out from others, and each can be split only by the things it is recorded with. Figures that share a split can share a chart.</p>
        <div className="space-y-3 px-3 pb-3">
          {GROUPS.map((g) => <Card key={g} title={g}><div className="overflow-x-auto"><table className="table"><thead><tr><th>Figure</th><th>Worked out from</th><th>Can be split by</th></tr></thead><tbody>
            {figuresIn(g).map(([k, f]) => <tr key={k}><td title={f.help}>{f.label}</td><td>{f.from ? f.from.map((x) => FIGURES[x].label).join(", ") : "Posted entries"}</td><td>{f.by.map((s) => SPLITS[s]).join(", ") || "One total only"}</td></tr>)}
          </tbody></table></div></Card>)}
        </div>
      </details>
    </div>
  );
}
