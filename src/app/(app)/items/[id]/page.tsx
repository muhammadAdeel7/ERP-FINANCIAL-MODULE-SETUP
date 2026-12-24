import Link from "next/link";
import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { items } from "@/db/schema";
import { getCtx } from "@/lib/session";
import { formLookups, today } from "@/lib/lookups";
import { can } from "@/domain/core/permissions";
import { D } from "@/domain/money";
import { stockCard, stockOnHand } from "@/domain/inv/reports";
import { ItemForm } from "@/components/item-form";
import { RecordHistory } from "@/components/history";
import { Card, EmptyRow, Money, PageHeader, fmtDate } from "@/components/ui";

const KIND: Record<string, string> = { purchase: "Bought", sale: "Sold", sale_return: "Returned by customer", purchase_return: "Returned to supplier", price_change: "Price difference", opening: "Opening stock", adjustment: "Adjustment", issue: "Own use", transfer: "Transfer", count: "Count difference", landed_cost: "Landed cost", reversal: "Reversal" };

export default async function ItemPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id) || 0, ctx = await getCtx(), [item] = await ctx.db.select().from(items).where(and(eq(items.id, id), eq(items.companyId, ctx.companyId))); if (!item) notFound();
  const card = await stockCard(ctx, id), held = item.stocked ? (await stockOnHand(ctx, today())).rows.find((r) => r.item.id === id) : undefined;
  return (<>
    <PageHeader title={item.name} subtitle={<><span className="code">{item.code}</span> · {item.kind === "goods" ? "Goods" : "Service"}{held && <> · {D(held.qty).toString()} in stock, worth Rs <Money value={held.value} /></>}</>} />
    {held && held.at.length > 0 && <Card title="In stock today" className="mb-4"><table className="table"><thead><tr><th>Location</th><th className="num">Quantity</th><th className="num">Value at cost</th></tr></thead><tbody>{held.at.map((r) => <tr key={r.locationId}><td>{r.location}</td><td className="num">{r.qty}</td><td className="num"><Money value={r.value} /></td></tr>)}</tbody></table></Card>}
    {(item.stocked || card.rows.length > 0) && <Card title="Stock card" className="mb-4"><div className="max-h-[480px] overflow-auto"><table className="table"><thead><tr><th>Date</th><th>What happened</th><th>Document</th><th>Location</th><th className="num">In / (out)</th><th className="num">Value</th><th className="num">Balance</th><th className="num">Balance value</th></tr></thead>
      <tbody>{card.rows.length === 0 && <EmptyRow cols={8}>No stock movements yet.</EmptyRow>}{card.rows.map(({ m, location, balance, balanceValue }) => <tr key={m.id}><td>{fmtDate(m.moveDate)}</td><td>{KIND[m.kind] ?? m.kind}</td><td>{m.journalId ? <Link className="link code" href={`/gl/journals/${m.journalId}`}>{m.docNo}</Link> : <span className="code">{m.docNo}</span>}</td><td>{location}</td>
        <td className="num">{D(m.quantity).isZero() ? "" : D(m.quantity).lt(0) ? `(${D(m.quantity).abs().toString()})` : D(m.quantity).toString()}</td><td className="num"><Money value={m.value} /></td><td className="num">{balance}</td><td className="num"><Money value={balanceValue} /></td></tr>)}</tbody></table></div>{card.more && <p className="border-t border-line px-4 py-2 text-[12.5px] text-muted">Showing the latest 200 movements.</p>}</Card>}
    {can(ctx, "master.edit") && <ItemForm lk={await formLookups(ctx)} item={item} moved={card.rows.length > 0} />}
    <RecordHistory ctx={ctx} entity="item" id={id} />
  </>);
}
