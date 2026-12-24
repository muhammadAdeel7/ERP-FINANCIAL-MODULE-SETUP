import Link from "next/link";
import { getCtx } from "@/lib/session";
import { formLookups } from "@/lib/lookups";
import { depreciationRuns, previewDepreciation } from "@/domain/fa/assets";
import { currentPeriod } from "@/domain/dashboard";
import { runDepreciationAction } from "@/app/actions";
import { ActionButton } from "@/components/client";
import { Card, Empty, Money, PageHeader, fmtDate } from "@/components/ui";

export default async function Depreciation({ searchParams }: { searchParams: Promise<{ period?: string }> }) {
  const ctx = await getCtx();
  const sp = await searchParams;
  const lk = await formLookups(ctx);
  const cur = await currentPeriod(ctx);
  const periodId = sp.period ? Number(sp.period) : cur.id;
  const [preview, runs] = await Promise.all([previewDepreciation(ctx, periodId), depreciationRuns(ctx)]);
  const done = runs.find((r) => r.run.periodId === periodId);
  const charged = preview.lines.filter((l) => Number(l.amount) > 0);
  return (
    <>
      <PageHeader title="Run depreciation" subtitle="Charges every month not yet depreciated up to the chosen period (full-month convention), in one journal grouped by account and department." />
      <form className="mb-4 flex items-end gap-3">
        <label><span className="label">Period</span><select name="period" defaultValue={periodId} className="select">{lk.periods.map((p) => <option key={p.id} value={p.id}>{p.name}{p.status === "closed" ? " (closed)" : ""}</option>)}</select></label>
        <button className="btn">Preview</button>
      </form>
      <Card title={`Preview — ${preview.period.name}`} actions={done
        ? <span className="text-[13px] text-good">Posted {fmtDate(done.run.createdAt)} {done.run.journalId && <Link className="link" href={`/gl/journals/${done.run.journalId}`}>View journal</Link>}</span>
        : <ActionButton variant="primary" action={runDepreciationAction.bind(null, periodId)} confirm={`Post depreciation of Rs ${preview.total} for ${preview.period.name}?`}>Run and post</ActionButton>}>
        {done ? <Empty>Depreciation for this period has been posted.</Empty> : charged.length === 0 ? <Empty>Nothing to depreciate for this period.</Empty> : (
          <table className="table">
            <thead><tr><th>Asset</th><th>Description</th><th>Category</th><th>From</th><th className="num">Months</th><th className="num">Cost</th><th className="num">Depreciated so far</th><th className="num">This run</th></tr></thead>
            <tbody>{charged.map((l) => <tr key={l.asset.id}><td><Link className="link code" href={`/fa/assets/${l.asset.id}`}>{l.asset.number}</Link></td><td>{l.asset.description}</td><td>{l.category.code}</td><td>{l.fromMonth}</td>
              <td className="num">{l.months}</td><td className="num"><Money value={l.asset.cost} /></td><td className="num"><Money value={l.asset.accumulatedDepr} blankZero /></td><td className="num"><Money value={l.amount} /></td></tr>)}</tbody>
            <tfoot><tr><td colSpan={7}>Total</td><td className="num"><Money value={preview.total} /></td></tr></tfoot>
          </table>)}
      </Card>
      <Card className="mt-4" title="Run history">
        {runs.length === 0 ? <Empty>No runs yet.</Empty> : (
          <table className="table"><thead><tr><th>Period</th><th>Posted</th><th className="num">Assets</th><th className="num">Amount</th><th>Journal</th></tr></thead>
            <tbody>{runs.map((r) => <tr key={r.run.id}><td>{r.period}</td><td>{fmtDate(r.run.createdAt)}</td><td className="num">{r.run.assetCount}</td><td className="num"><Money value={r.run.totalAmount} /></td>
              <td>{r.run.journalId && <Link className="link" href={`/gl/journals/${r.run.journalId}`}>View</Link>}</td></tr>)}</tbody></table>)}
      </Card>
    </>
  );
}
