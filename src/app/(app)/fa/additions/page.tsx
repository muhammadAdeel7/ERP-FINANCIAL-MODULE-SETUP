import Link from "next/link";
import { getCtx } from "@/lib/session";
import { formLookups } from "@/lib/lookups";
import { listCategories, pendingAdditions } from "@/domain/fa/assets";
import { addFromPayablesAction } from "@/app/actions";
import { SubmitForm } from "@/components/client";
import { Card, Empty, Money, PageHeader, fmtDate } from "@/components/ui";
import { AssetFields } from "../asset-fields";

export default async function Additions() {
  const ctx = await getCtx();
  const [rows, cats, lk] = await Promise.all([pendingAdditions(ctx), listCategories(ctx), formLookups(ctx)]);
  return (
    <>
      <PageHeader title="Additions from Payables" subtitle="Posted supplier-bill lines charged to an asset account that are not yet in the asset register. Cost includes any input tax that could not be claimed and was capitalised." />
      {rows.length === 0 ? <Card><Empty>Nothing waiting. Every capital purchase from Payables is in the register.</Empty></Card> : (
        <div className="space-y-4">
          {rows.map((r) => (
            <Card key={r.lineId} title={<span><Link className="link" href={`/ap/bills/${r.billId}`}>{r.billNo}</Link> · {r.vendor} · {fmtDate(r.billDate)} · {r.accountCode} {r.accountName}</span>}
              actions={<span className="text-[13px]">Cost <b><Money value={r.cost} /></b>{Number(r.capitalisedTax) > 0 && <span className="text-muted"> (incl. <Money value={r.capitalisedTax} /> tax)</span>}</span>}>
              <SubmitForm action={addFromPayablesAction.bind(null, r.lineId)} submitLabel="Add to register" className="p-4">
                <AssetFields cats={cats} lk={lk} only={r.categories.map((c) => c.id)} defaults={{ description: r.description, inServiceDate: r.billDate }} />
              </SubmitForm>
            </Card>
          ))}
        </div>)}
    </>
  );
}
