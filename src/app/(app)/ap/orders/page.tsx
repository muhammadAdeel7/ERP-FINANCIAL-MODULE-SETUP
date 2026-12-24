import Link from "next/link";
import { getCtx } from "@/lib/session";
import { can } from "@/domain/core/permissions";
import { listPurchaseOrders } from "@/domain/ap/purchase-orders";
import { Card, EmptyRow, Money, PageHeader, Status, fmtDate } from "@/components/ui";

const FILTERS = [["", "All"], ["draft", "Draft"], ["pending_approval", "Waiting for approval"], ["approved", "Approved"], ["closed", "Closed"]];

export default async function Orders({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const ctx = await getCtx(), want = (await searchParams).status, status = FILTERS.some(([k]) => k && k === want) ? want : undefined, rows = await listPurchaseOrders(ctx, status);
  return (<>
    <PageHeader title="Purchase orders" subtitle="What has been ordered, received and billed. An order needs a second person's approval before goods can be received on it." actions={can(ctx, "po.manage") && <Link className="btn btn-primary" href="/ap/orders/new">New purchase order</Link>} />
    <nav className="mb-4 flex flex-wrap gap-4 text-[13px]" aria-label="Order status">{FILTERS.map(([k, l]) => <Link key={k} href={k ? `?status=${k}` : "/ap/orders"} aria-current={(status ?? "") === k ? "page" : undefined} className={(status ?? "") === k ? "font-semibold text-navy" : "link"}>{l}</Link>)}</nav>
    <Card><div className="overflow-x-auto"><table className="table"><thead><tr><th>Order</th><th>Supplier</th><th>Ordered</th><th>Expected</th><th className="num">Total</th><th className="num">Received</th><th className="num">Billed</th><th>Status</th></tr></thead>
      <tbody>{rows.length === 0 && <EmptyRow cols={8}>No purchase orders here.</EmptyRow>}{rows.map((r) => <tr key={r.po.id}><td><Link className="link code" href={`/ap/orders/${r.po.id}`}>{r.po.number}</Link></td><td>{r.vendor}</td><td>{fmtDate(r.po.orderDate)}</td><td>{fmtDate(r.po.expectedDate) || "—"}</td>
        <td className="num"><Money value={r.po.total} /></td><td className="num"><Money value={r.received} blankZero /></td><td className="num"><Money value={r.billed} blankZero /></td><td><Status value={r.po.status} /></td></tr>)}</tbody></table></div></Card>
  </>);
}
