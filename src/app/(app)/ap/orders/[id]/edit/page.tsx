import { notFound, redirect } from "next/navigation";
import { getCtx } from "@/lib/session";
import { formLookups } from "@/lib/lookups";
import { getPurchaseOrder } from "@/domain/ap/purchase-orders";
import { OrderForm } from "@/components/order-form";
import { PageHeader } from "@/components/ui";

export default async function EditOrder({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await getCtx(), order = await getPurchaseOrder(ctx, Number((await params).id) || 0); if (!order) notFound(); if (order.po.status !== "draft") redirect(`/ap/orders/${order.po.id}`);
  return (<><PageHeader title={`Edit ${order.po.number}`} /><OrderForm lk={await formLookups(ctx)} order={order} /></>);
}
