import Link from "next/link";
import { eq } from "drizzle-orm";
import { locations } from "@/db/schema";
import { getCtx } from "@/lib/session";
import { today } from "@/lib/lookups";
import { isDate } from "@/domain/core/dates";
import { stockOnHand } from "@/domain/inv/reports";
import { Card, EmptyRow, Field, Money, PageHeader } from "@/components/ui";

export default async function Stock({ searchParams }: { searchParams: Promise<{ date?: string; loc?: string }> }) {
  const sp = await searchParams, ctx = await getCtx(), at = isDate(sp.date) ? sp.date : today(), locs = await ctx.db.select().from(locations).where(eq(locations.companyId, ctx.companyId)), loc = locs.find((l) => String(l.id) === sp.loc)?.id;
  const { rows, total } = await stockOnHand(ctx, at, loc);
  return (<>
    <PageHeader title="Stock on hand" subtitle="Quantity and value at cost, on any date." actions={<a className="btn" href={`/export/stock?date=${at}${loc ? `&loc=${loc}` : ""}`}>Export to Excel</a>} />
    <form className="mb-4 flex flex-wrap items-end gap-2"><Field label="On"><input type="date" name="date" className="input" defaultValue={at} /></Field><Field label="Location"><select name="loc" className="select" defaultValue={loc ?? ""}><option value="">All locations</option>{locs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field><button className="btn">Show</button></form>
    <Card><div className="overflow-x-auto"><table className="table"><thead><tr><th>Code</th><th>Item</th><th>Where</th><th className="num">Quantity</th><th>Unit</th><th className="num">Cost of one</th><th className="num">Value</th></tr></thead>
      <tbody>{rows.length === 0 && <EmptyRow cols={7}>No items are kept in stock yet. Open Items, choose an item and tick &quot;Count and value this item in stock&quot;.</EmptyRow>}
        {rows.map((r) => <tr key={r.item.id}><td><Link className="link code" href={`/items/${r.item.id}`}>{r.item.code}</Link></td><td>{r.item.name}{r.low && <span className="ml-2 text-[12px] text-warn">Time to reorder</span>}</td><td className="text-[12.5px]">{r.at.map((x) => `${x.location}: ${x.qty}`).join(", ") || "—"}</td><td className="num">{r.qty}</td><td className="text-[12px]">{r.item.uom}</td><td className="num">{r.unitCost ? <Money value={r.unitCost} /> : "—"}</td><td className="num"><Money value={r.value} /></td></tr>)}
        {rows.length > 0 && <tr><td colSpan={6} className="font-semibold">Total</td><td className="num font-semibold"><Money value={total} /></td></tr>}</tbody></table></div></Card>
  </>);
}
