import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { parties } from "@/db/schema";
import { getCtx } from "@/lib/session";
import { KINDS, isKind, listDocuments, type DocKind } from "@/domain/documents";
import { canOpen } from "@/lib/responsibilities";
import { Badge, Card, PageHeader, fmtDate } from "@/components/ui";
import { formatMoney } from "@/domain/money";

const AREAS = ["Receivables", "Payables", "General ledger", "Payroll"] as const;

export default async function Documents({ searchParams }: { searchParams: Promise<{ kind?: string; from?: string; to?: string; party?: string; drafts?: string }> }) {
  const sp = await searchParams;
  const ctx = await getCtx();
  const allowed = (Object.keys(KINDS) as DocKind[]).filter((k) => canOpen(KINDS[k].module, ctx.responsibilities, ctx.role));
  const kind = sp.kind && isKind(sp.kind) && allowed.includes(sp.kind) ? sp.kind : undefined;
  const filter = { kind, from: sp.from || undefined, to: sp.to || undefined, partyId: sp.party ? Number(sp.party) : undefined, includeDrafts: sp.drafts === "1" };
  const rows = (await listDocuments(ctx, filter)).filter((r) => allowed.includes(r.kind));
  const counts = new Map<DocKind, number>();
  for (const r of await listDocuments(ctx, { from: filter.from, to: filter.to, partyId: filter.partyId })) counts.set(r.kind, (counts.get(r.kind) ?? 0) + 1);
  const people = await ctx.db.select({ id: parties.id, name: parties.legalName }).from(parties)
    .where(eq(parties.companyId, ctx.companyId)).orderBy(asc(parties.legalName));
  const qs = (extra: Record<string, string | undefined> = {}) => new URLSearchParams(Object.entries({ ...sp, ...extra }).filter(([, v]) => v) as [string, string][]).toString();
  const shown = rows.slice(0, 500);

  return (<>
    <PageHeader title="Documents" subtitle="Every invoice, note, voucher, certificate and statement, prepared automatically from what has been recorded. View one, print it or save it as PDF, or print a whole batch at once."
      actions={<>
        <Link className="btn" href={`/documents/export?${qs()}`}>Download register (CSV)</Link>
        <Link className="btn btn-primary" href={`/print/batch?${qs()}`} target="_blank">Print all shown</Link>
      </>} />

    <div className="mb-4 grid grid-cols-1 gap-3 md:grid-cols-3">
      {AREAS.map((area) => {
        const ks = allowed.filter((k) => KINDS[k].area === area);
        if (!ks.length) return null;
        return (
          <Card key={area} title={area}>
            <ul className="divide-y divide-line">{ks.map((k) => (
              <li key={k}><Link href={`/documents?${qs({ kind: k })}`} className={`flex items-center justify-between px-4 py-2 text-[13px] hover:bg-paper ${kind === k ? "bg-brand-soft font-semibold text-navy" : ""}`}>
                <span>{KINDS[k].plural}</span><span className="text-muted">{counts.get(k) ?? 0}</span></Link></li>))}
            </ul>
          </Card>);
      })}
    </div>

    <form className="card mb-4 flex flex-wrap items-end gap-3 px-4 py-3">
      <label className="text-[12px] text-muted">Document type<select name="kind" defaultValue={kind ?? ""} className="select mt-0.5 block !w-60">
        <option value="">All types</option>
        {AREAS.map((a) => <optgroup key={a} label={a}>{allowed.filter((k) => KINDS[k].area === a).map((k) => <option key={k} value={k}>{KINDS[k].plural}</option>)}</optgroup>)}
      </select></label>
      <label className="text-[12px] text-muted">Customer or supplier<select name="party" defaultValue={sp.party ?? ""} className="select mt-0.5 block !w-60">
        <option value="">Everyone</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <label className="text-[12px] text-muted">From<input type="date" name="from" defaultValue={sp.from} className="input mt-0.5 block !w-40" /></label>
      <label className="text-[12px] text-muted">To<input type="date" name="to" defaultValue={sp.to} className="input mt-0.5 block !w-40" /></label>
      <label className="flex items-center gap-1.5 pb-2 text-[12.5px]"><input type="checkbox" name="drafts" value="1" defaultChecked={sp.drafts === "1"} />Include drafts</label>
      <button className="btn">Show</button>
      {(sp.kind || sp.party || sp.from || sp.to || sp.drafts) && <a href="/documents" className="link pb-2 text-[12.5px]">Clear</a>}
    </form>

    <Card title={`${rows.length} document${rows.length === 1 ? "" : "s"}${rows.length > shown.length ? ` (first ${shown.length} shown)` : ""}`}>
      <div className="overflow-x-auto"><table className="table">
        <thead><tr><th>Type</th><th>Number</th><th>Date</th><th>Customer / supplier</th><th>Details</th><th className="num">Amount</th><th>Status</th><th></th></tr></thead>
        <tbody>{shown.length === 0 ? <tr><td colSpan={8} className="py-6 text-center text-muted">No documents for this selection.</td></tr> : shown.map((r) => {
          const href = `/print/${r.kind}/${r.id}${r.kind === "statement" ? `?${new URLSearchParams({ ...(sp.from ? { from: sp.from } : {}), ...(sp.to ? { to: sp.to } : {}) })}` : ""}`;
          return <tr key={`${r.kind}-${r.id}`}>
            <td className="whitespace-nowrap">{KINDS[r.kind].label}</td>
            <td className="code whitespace-nowrap">{r.number}</td>
            <td className="whitespace-nowrap">{fmtDate(r.date)}</td>
            <td>{r.party ?? <span className="text-muted">—</span>}</td>
            <td className="max-w-[260px] truncate text-[12.5px] text-muted">{r.extra ?? ""}</td>
            <td className="num">{r.amount ? formatMoney(r.amount) : ""}</td>
            <td>{r.status === "draft" ? <Badge tone="warn">draft</Badge> : <span className="text-[12.5px] text-muted">{r.status.replace(/_/g, " ")}</span>}</td>
            <td className="whitespace-nowrap text-right"><Link className="link" href={href} target="_blank">View / print</Link></td>
          </tr>;
        })}</tbody>
      </table></div>
    </Card>
    <p className="mt-3 text-[12.5px] text-muted">To save as PDF, open a document (or Print all shown) and choose Print or save as PDF, then pick “Save as PDF” as the printer. Drafts print with a DRAFT mark.</p>
  </>);
}
