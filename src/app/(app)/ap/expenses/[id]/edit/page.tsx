import { notFound, redirect } from "next/navigation";
import { getCtx } from "@/lib/session";
import { getClaim } from "@/domain/expenses";
import { ClaimForm } from "@/components/claim-form";
import { PageHeader } from "@/components/ui";

export default async function EditClaim({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await getCtx(), claim = await getClaim(ctx, Number((await params).id) || 0); if (!claim) notFound(); if (!["draft", "rejected"].includes(claim.c.status)) redirect(`/ap/expenses/${claim.c.id}`);
  return (<><PageHeader title={`Edit ${claim.c.number}`} /><ClaimForm ctx={ctx} claim={claim} /></>);
}
