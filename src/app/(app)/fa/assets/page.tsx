import Link from "next/link";
import { getCtx } from "@/lib/session";
import { listAssets, listCategories } from "@/domain/fa/assets";
import { D, sum } from "@/domain/money";
import { Card, Empty, Money, PageHeader, Status, fmtDate } from "@/components/ui";

export default async function AssetWorkbench({ searchParams }: { searchParams: Promise<{ status?: string; category?: string }> }) {
  const ctx = await getCtx();
  const sp = await searchParams;
  const [rows, cats] = await Promise.all([listAssets(ctx, { status: sp.status || undefined, categoryId: sp.category ? Number(sp.category) : undefined }), listCategories(ctx)]);
  const nbv = (r: (typeof rows)[number]) => (r.a.status === "retired" ? D(0) : D(r.a.cost).minus(r.a.accumulatedDepr));
  return (
    <>
      <PageHeader title="Asset workbench" subtitle="Every asset in the register, its cost, depreciation to date and net book value."
        actions={<><Link className="btn" href="/print/asset-tags" target="_blank">Print tags</Link><Link className="btn" href="/fa/additions">Additions from Payables</Link><Link className="btn btn-primary" href="/fa/assets/new">Add asset</Link></>} />
      <form className="mb-4 flex flex-wrap items-end gap-3">
        <label><span className="label">Status</span><select name="status" defaultValue={sp.status ?? ""} className="select"><option value="">All</option><option value="active">Active</option><option value="fully_depreciated">Fully depreciated</option><option value="retired">Retired</option></select></label>
        <label><span className="label">Category</span><select name="category" defaultValue={sp.category ?? ""} className="select"><option value="">All</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</select></label>
        <button className="btn">Filter</button>
      </form>
      <Card>{rows.length === 0 ? <Empty>No assets yet. Add one, or bring in assets bought through Payables.</Empty> : (
        <table className="table">
          <thead><tr><th>Asset</th><th>Description</th><th>Category</th><th>Dept</th><th>In service</th><th>Status</th><th className="num">Cost</th><th className="num">Accumulated depreciation</th><th className="num">Net book value</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.a.id}><td><Link className="link code" href={`/fa/assets/${r.a.id}`}>{r.a.number}</Link></td><td>{r.a.description}</td><td>{r.categoryCode}</td><td>{r.department}</td>
              <td>{fmtDate(r.a.inServiceDate)}</td><td><Status value={r.a.status} /></td><td className="num"><Money value={r.a.cost} /></td>
              <td className="num"><Money value={r.a.accumulatedDepr} blankZero /></td><td className="num"><Money value={nbv(r).toFixed(2)} /></td></tr>))}</tbody>
          <tfoot><tr><td colSpan={6}>Total ({rows.length})</td><td className="num"><Money value={sum(rows.filter((r) => r.a.status !== "retired").map((r) => r.a.cost)).toFixed(2)} /></td>
            <td className="num"><Money value={sum(rows.filter((r) => r.a.status !== "retired").map((r) => r.a.accumulatedDepr)).toFixed(2)} /></td><td className="num"><Money value={sum(rows.map(nbv)).toFixed(2)} /></td></tr></tfoot>
        </table>)}</Card>
    </>
  );
}
