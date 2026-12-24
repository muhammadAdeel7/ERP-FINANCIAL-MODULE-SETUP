import { AddMany } from "@/components/add-many";
import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { accounts, items } from "@/db/schema";
import { getCtx } from "@/lib/session";
import { can } from "@/domain/core/permissions";
import { Card, EmptyRow, Money, PageHeader } from "@/components/ui";

export default async function Items() {
  const ctx = await getCtx();
  const rows = await ctx.db.select().from(items).where(eq(items.companyId, ctx.companyId)).orderBy(asc(items.code));
  const accs = await ctx.db.select().from(accounts).where(eq(accounts.companyId, ctx.companyId));
  const a = (id: number | null) => { const x = accs.find((y) => y.id === id); return x ? `${x.code} ${x.name}` : "—"; };
  return (<>
    <PageHeader title="Items and services" subtitle="What you buy and sell, how it is taxed, and whether it is kept in stock." actions={can(ctx, "master.edit") && <><Link className="btn btn-primary" href="/items/new">New item</Link><AddMany kind="items" /></>} />
    <Card><div className="overflow-x-auto"><table className="table">
      <thead><tr><th>Code</th><th>Name</th><th>Type</th><th>Stock</th><th>HS code</th><th>UoM</th><th>Tax category</th><th className="num">Retail price</th><th>Revenue account</th><th>Purchase account</th></tr></thead>
      <tbody>{rows.length === 0 && <EmptyRow cols={10}>No items yet.</EmptyRow>}{rows.map((i) => <tr key={i.id}><td><Link className="link code" href={`/items/${i.id}`}>{i.code}</Link></td><td>{i.name}{!i.isActive && <span className="text-muted"> (not in use)</span>}</td><td className="capitalize">{i.kind}</td>
        <td>{i.stocked ? (i.costing === "fifo" ? "First in, first out" : "Average cost") : "—"}</td><td className="code">{i.hsCode ?? "—"}</td><td className="text-[12px]">{i.uom}</td>
        <td className="capitalize">{i.taxCategory.replace("_", " ")}{i.taxCodeOverride && <span className="code text-muted"> · {i.taxCodeOverride}</span>}</td><td className="num">{i.retailPrice ? <Money value={i.retailPrice} /> : ""}</td>
        <td className="text-[12px]">{a(i.revenueAccountId)}</td><td className="text-[12px]">{a(i.stocked ? i.inventoryAccountId : i.expenseAccountId)}</td></tr>)}</tbody>
    </table></div></Card>
  </>);
}
