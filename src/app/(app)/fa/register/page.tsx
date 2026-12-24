import Link from "next/link";
import { getCtx } from "@/lib/session";
import { today } from "@/lib/lookups";
import { assetRegister } from "@/domain/fa/assets";
import { Card, Empty, Money, PageHeader, Status, fmtDate } from "@/components/ui";

export default async function Register({ searchParams }: { searchParams: Promise<{ asOf?: string }> }) {
  const ctx = await getCtx();
  const { asOf = today() } = await searchParams;
  const r = await assetRegister(ctx, asOf);
  return (
    <>
      <PageHeader title="Asset register" subtitle="Book values from the ledger and tax written-down values under the Third Schedule, side by side for the tax computation." />
      <form className="mb-4 flex items-end gap-3"><label><span className="label">As of</span><input type="date" name="asOf" defaultValue={asOf} className="input" /></label><button className="btn">Run</button></form>
      <Card>{r.lines.length === 0 ? <Empty>No assets in service at this date.</Empty> : (
        <table className="table">
          <thead><tr><th>Asset</th><th>Description</th><th>Category</th><th>In service</th><th>Status</th><th className="num">Cost</th><th className="num">Accum. depr.</th><th className="num">Book NBV</th><th className="num">Tax rate</th><th className="num">Tax allowance (year)</th><th className="num">Tax WDV</th></tr></thead>
          <tbody>{r.lines.map((l) => <tr key={l.a.id} className={l.retired ? "text-muted" : ""}><td><Link className="link code" href={`/fa/assets/${l.a.id}`}>{l.a.number}</Link></td><td>{l.a.description}</td><td>{l.categoryCode}</td><td>{fmtDate(l.a.inServiceDate)}</td><td><Status value={l.a.status} /></td>
            <td className="num"><Money value={l.a.cost} /></td><td className="num"><Money value={l.a.accumulatedDepr} blankZero /></td><td className="num"><Money value={l.nbv} /></td>
            <td className="num">{l.taxRate ? `${Number(l.taxRate)}%` : "—"}</td><td className="num"><Money value={l.tax?.currentYear ?? 0} blankZero /></td><td className="num"><Money value={l.tax?.wdvClosing ?? 0} blankZero /></td></tr>)}</tbody>
          <tfoot><tr><td colSpan={5}>Total in use</td><td className="num"><Money value={r.totals.cost} /></td><td className="num"><Money value={r.totals.accum} /></td><td className="num"><Money value={r.totals.nbv} /></td><td></td><td></td><td className="num"><Money value={r.totals.taxWdv} /></td></tr></tfoot>
        </table>)}</Card>
    </>
  );
}
