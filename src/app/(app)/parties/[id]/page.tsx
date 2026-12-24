import { Files } from "@/components/files";
import { RecordHistory } from "@/components/history";
import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { parties } from "@/db/schema";
import { getCtx } from "@/lib/session";
import { formLookups } from "@/lib/lookups";
import { PageHeader } from "@/components/ui";
import { PartyForm } from "../form";

export default async function EditParty({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  const ctx = await getCtx();
  const [p] = await ctx.db.select().from(parties).where(and(eq(parties.id, id), eq(parties.companyId, ctx.companyId)));
  if (!p) notFound();
  const lk = await formLookups(ctx);
  const { id: _i, companyId: _c, createdAt: _d, isActive: _a, ...rest } = p;
  return (<>
    <PageHeader title={p.legalName} subtitle={`${p.code} · posted documents keep the registration data they were posted with`} />
    <PartyForm wht={lk.wht} id={id} initial={rest} />
    <Files ctx={ctx} entity="party" id={id} />
    <RecordHistory ctx={ctx} entity="party" id={id} />
  </>);
}
