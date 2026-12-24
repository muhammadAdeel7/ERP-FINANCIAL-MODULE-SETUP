import { PastUploads } from "@/components/past-uploads";
import { Notice, PageHeader } from "@/components/ui";
import { UploadForm } from "@/components/upload-form";
import { listUploads } from "@/domain/upload";
import { kindsFor } from "@/domain/upload/catalog";
import { getCtx } from "@/lib/session";

export default async function UploadData({ searchParams }: { searchParams: Promise<{ kind?: string }> }) {
  const ctx = await getCtx(), { kind } = await searchParams, past = await listUploads(ctx);
  const kinds = kindsFor(ctx), has = (k?: string) => kinds.some((x) => x.key === k), asked = has(kind) ? kind! : null;
  return (<>
    <PageHeader title="Upload data" subtitle="Add many records at once from Excel. Every row is checked first, and nothing is saved until all of them are right." />
    {kinds.length ? <UploadForm key={asked ?? ""} kinds={kinds} initial={asked ?? (has("journals") ? "journals" : kinds[0].key)} /> : <Notice>Your role cannot add these records.</Notice>}
    <div className="mt-6"><PastUploads rows={past} /></div>
  </>);
}
