import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { accounts } from "@/db/schema";
import { getCtx } from "@/lib/session";
import { trialBalance } from "@/domain/reports";
import { currentPeriod } from "@/domain/dashboard";
import { Badge, Card, Money, PageHeader } from "@/components/ui";

const CLASS_LABEL: Record<string, string> = { asset: "Assets", liability: "Liabilities", equity: "Equity", revenue: "Revenue", cost_of_sales: "Cost of sales", operating_expense: "Operating expenses", other: "Other income and expenses", income_tax: "Taxation", system: "System and clearing" };

export default async function Accounts() {
  const ctx = await getCtx();
  const all = await ctx.db.select().from(accounts).where(eq(accounts.companyId, ctx.companyId)).orderBy(asc(accounts.code));
  const p = await currentPeriod(ctx);
  const tb = await trialBalance(ctx, "1900-01-01", p.endDate);
  const bal = new Map(tb.lines.map((l) => [l.id, l.closing]));
  const groups = Object.keys(CLASS_LABEL).map((c) => ({ c, rows: all.filter((a) => a.class === c) })).filter((g) => g.rows.length);
  return (
    <>
      <PageHeader title="Chart of accounts" subtitle={`${all.length} natural accounts · ${all.filter((a) => a.isTaxAccount).length} tax accounts tagged by tax type · balances at ${p.name}`} />
      <div className="space-y-4">
        {groups.map((g) => (
          <Card key={g.c} title={`${CLASS_LABEL[g.c]} (${g.rows.length})`}>
            <table className="table">
              <thead><tr><th className="w-[80px]">Code</th><th>Account</th><th>Category</th><th>Normal</th><th>Flags</th><th className="num">Balance (Dr +)</th></tr></thead>
              <tbody>{g.rows.map((a) => (
                <tr key={a.id}>
                  <td className="code">{a.code}</td>
                  <td><Link className="link" href={`/gl/accounts/${a.id}`}>{a.name}</Link>{a.notes && <div className="text-[12px] text-muted">{a.notes}</div>}</td>
                  <td className="text-muted">{a.category}</td>
                  <td className="uppercase text-[12px] text-muted">{a.normalBalance}</td>
                  <td className="space-x-1">{a.isControl && <Badge tone="info">{a.controlModule?.toUpperCase()} control</Badge>}{a.taxTag && <Badge tone="warn">{a.taxTag.replace(/_/g, " ")}</Badge>}</td>
                  <td className="num"><Money value={bal.get(a.id) ?? 0} blankZero /></td>
                </tr>))}
              </tbody>
            </table>
          </Card>))}
      </div>
    </>
  );
}
