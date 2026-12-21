import { getCtx } from "@/lib/session";
import { formLookups } from "@/lib/lookups";
import { currentPeriod } from "@/domain/dashboard";
import { withholdingStatement } from "@/domain/reports";
import { can } from "@/domain/core/permissions";
import Link from "next/link";
import { Card, Money, PageHeader, fmtDate } from "@/components/ui";
import { DepositForm } from "./form";

export default async function Withholding({ searchParams }: { searchParams: Promise<{ period?: string }> }) {
  const sp = await searchParams;
  const ctx = await getCtx();
  const lk = await formLookups(ctx);
  const periodId = sp.period ? Number(sp.period) : (await currentPeriod(ctx)).id;
  const st = await withholdingStatement(ctx, periodId);
  const pname = lk.periods.find((p) => p.id === periodId)?.name;
  return (<>
    <PageHeader title={`Withholding register — ${pname}`} subtitle="Tax deducted from vendors (to deposit and certify) and tax deducted from us by customers (to claim against income tax)." />
    <form className="mb-4 flex items-center gap-2"><select name="period" defaultValue={periodId} className="select !w-auto">{lk.periods.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select><button className="btn">Show</button>
      <Link className="link ml-auto text-[12.5px]" href={`/export/withholding?period=${periodId}`}>Export CSV</Link></form>
    <Card title={`Deducted by us — total ${st.totalByUs}, not yet deposited ${st.undeposited}`} className="mb-4">
      <DepositForm canFile={can(ctx, "tax.file")} banks={lk.banks} rows={st.byUs.map((e) => ({ id: e.id, date: e.entryDate, party: e.party, ntn: e.partyNtn ?? "", section: e.section ?? "", category: e.category, base: e.baseAmount, rate: e.rate ?? "0", amount: e.amount, atl: e.payeeAtlStatus ?? "", challan: e.challanNo, depositedOn: e.depositedOn }))} />
    </Card>
    <Card title={`Deducted from us by customers — total ${st.totalFromUs} (advance tax receivable)`}>
      <table className="table"><thead><tr><th>Date</th><th>Customer</th><th>NTN</th><th>Type</th><th>Certificate</th><th className="num">Base settled</th><th className="num">Withheld</th></tr></thead>
        <tbody>{st.fromUs.map((e) => <tr key={e.id}><td>{fmtDate(e.entryDate)}</td><td>{e.party}</td><td className="code">{e.partyNtn}</td><td>{e.category}</td><td className="code">{e.certificateNo ?? <span className="text-warn">awaited</span>}</td><td className="num"><Money value={e.baseAmount} /></td><td className="num"><Money value={e.amount} /></td></tr>)}</tbody></table>
    </Card>
  </>);
}
