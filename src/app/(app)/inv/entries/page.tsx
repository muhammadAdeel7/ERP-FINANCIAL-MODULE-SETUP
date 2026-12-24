import Link from "next/link";
import { getCtx } from "@/lib/session";
import { can } from "@/domain/core/permissions";
import { DOC_KINDS, listStockDocs, type DocKind } from "@/domain/inv/docs";
import { Card, EmptyRow, Money, PageHeader, Status, fmtDate } from "@/components/ui";

const FILTERS = [["", "All"], ["draft", "Counting"], ["pending_approval", "Waiting for approval"], ["posted", "Posted"]];

export default async function Entries({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const ctx = await getCtx(), want = (await searchParams).status, status = FILTERS.some(([k]) => k && k === want) ? want : undefined, rows = await listStockDocs(ctx, { status });
  return (<>
    <PageHeader title="Stock entries" subtitle="Everything that changes stock apart from buying and selling. A second person approves each entry, except transfers." />
    {can(ctx, "stock.manage") && <div className="mb-4 flex flex-wrap gap-2">{Object.entries(DOC_KINDS).map(([k, l]) => <Link key={k} className="btn" href={`/inv/entries/new?kind=${k}`}>{l}</Link>)}</div>}
    <nav className="mb-4 flex flex-wrap gap-4 text-[13px]" aria-label="Entry status">{FILTERS.map(([k, l]) => <Link key={k} href={k ? `?status=${k}` : "/inv/entries"} aria-current={(status ?? "") === k ? "page" : undefined} className={(status ?? "") === k ? "font-semibold text-navy" : "link"}>{l}</Link>)}</nav>
    <Card><div className="overflow-x-auto"><table className="table"><thead><tr><th>Entry</th><th>Type</th><th>Date</th><th>Location</th><th>Reason</th><th className="num">Value</th><th>Prepared by</th><th>Status</th></tr></thead>
      <tbody>{rows.length === 0 && <EmptyRow cols={8}>No stock entries here.</EmptyRow>}{rows.map(({ d, by, location, value }) => <tr key={d.id}><td><Link className="link code" href={`/inv/entries/${d.id}`}>{d.number}</Link></td><td>{DOC_KINDS[d.kind as DocKind]}</td><td>{fmtDate(d.docDate)}</td><td>{location ?? "—"}</td><td>{d.reason}</td><td className="num">{d.status === "posted" || d.kind === "landed" ? <Money value={value} /> : "—"}</td><td>{by}</td><td><Status value={d.status} /></td></tr>)}</tbody></table></div></Card>
  </>);
}
