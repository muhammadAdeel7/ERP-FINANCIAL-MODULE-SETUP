import { asc, eq } from "drizzle-orm";
import { accounts, items } from "@/db/schema";
import { getCtx } from "@/lib/session";
import { Card, Money, PageHeader } from "@/components/ui";

export default async function Items() {
  const ctx = await getCtx();
  const rows = await ctx.db.select().from(items).where(eq(items.companyId, ctx.companyId)).orderBy(asc(items.code));
  const accs = await ctx.db.select().from(accounts).where(eq(accounts.companyId, ctx.companyId));
  const a = (id: number | null) => { const x = accs.find((y) => y.id === id); return x ? `${x.code} ${x.name}` : "—"; };
  return (<>
    <PageHeader title="Items and services" subtitle="HS code, unit of measure and tax category feed the tax engine and the FBR e-invoice payload." />
    <Card><table className="table">
      <thead><tr><th>Code</th><th>Name</th><th>Type</th><th>HS code</th><th>UoM</th><th>Tax category</th><th className="num">Retail price</th><th>Revenue account</th><th>Expense / asset account</th></tr></thead>
      <tbody>{rows.map((i) => <tr key={i.id}><td className="code">{i.code}</td><td>{i.name}</td><td className="capitalize">{i.kind}</td><td className="code">{i.hsCode ?? "—"}</td><td className="text-[12px]">{i.uom}</td>
        <td className="capitalize">{i.taxCategory.replace("_", " ")}{i.taxCodeOverride && <span className="code text-muted"> · {i.taxCodeOverride}</span>}</td><td className="num">{i.retailPrice ? <Money value={i.retailPrice} /> : ""}</td>
        <td className="text-[12px]">{a(i.revenueAccountId)}</td><td className="text-[12px]">{a(i.expenseAccountId)}</td></tr>)}</tbody>
    </table></Card>
  </>);
}
