import { AddMany } from "@/components/add-many";
import Link from "next/link";
import { getCtx } from "@/lib/session";
import { formLookups, today } from "@/lib/lookups";
import { listCategories } from "@/domain/fa/assets";
import { addAssetAction } from "@/app/actions";
import { SubmitForm } from "@/components/client";
import { Card, PageHeader } from "@/components/ui";
import { AssetFields } from "../../asset-fields";
import { AssetSource } from "./source";

export default async function NewAsset() {
  const ctx = await getCtx();
  const [lk, cats] = await Promise.all([formLookups(ctx), listCategories(ctx)]);
  const offsets = lk.accounts.filter((a) => !a.isControl && (a.class === "asset" || a.class === "liability" || a.class === "equity"));
  return (
    <>
      <PageHeader title="Add asset" subtitle={<>Describe the asset, then say how it was acquired. Invoice already entered in Payables? Use <Link className="link" href="/fa/additions">Additions from Payables</Link> so it is not counted twice.</>} actions={<AddMany kind="assets" />} />
      <Card><SubmitForm action={addAssetAction} submitLabel="Add asset" redirectTo="/fa/assets/{id}" className="p-4">
        <AssetFields cats={cats} lk={lk} defaults={{ inServiceDate: today() }} />
        <AssetSource today={today()} vendors={lk.vendors.map((v) => ({ id: v.id, label: `${v.code} · ${v.name}` }))}
          offsets={offsets.map((a) => ({ id: a.id, label: `${a.code} · ${a.name}` }))} defaultOffset={offsets.find((a) => a.code === "1570")?.id} />
      </SubmitForm></Card>
    </>
  );
}
