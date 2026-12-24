import Link from "next/link";
import { getCtx } from "@/lib/session";
import { formLookups } from "@/lib/lookups";
import { can } from "@/domain/core/permissions";
import { listEntities } from "@/domain/consolidation";
import { saveEntityAction } from "@/app/module-actions";
import { Area, FormCard, Inp, Sel, Tbl, opts } from "@/components/kit";
import { Card, Money, PageHeader, fmtDate } from "@/components/ui";

const METHOD = [{ value: "full", label: "Full consolidation (controlled)" }, { value: "equity", label: "Equity method (significant influence)" }];
export default async function Companies({ searchParams }: { searchParams: Promise<{ edit?: string }> }) {
  const ctx = await getCtx(), [rows, lk] = await Promise.all([listEntities(ctx), formLookups(ctx)]), edit = (await searchParams).edit, e = rows.find((r) => String(r.id) === edit);
  return (<>
    <PageHeader title="Group companies" subtitle="Subsidiaries and associates, how much of each is owned and what was paid." actions={<Link className="btn" href="/group">Group accounts</Link>} />
    <Card><Tbl head={["Code", "Company", "#Owned", "Included by", "Currency", "Since", "#Paid", "#Net assets then", ""]} empty="No companies yet." rows={rows.map((r) => [r.code, r.name, `${Number(r.ownership)}%`, r.method === "full" ? "Full consolidation" : "Equity method", r.currency, fmtDate(r.acquiredOn), <Money key="c" value={r.investmentCost} />, <Money key="n" value={r.netAssetsAcquired} />, can(ctx, "group.manage") ? <Link key="e" className="link" href={`?edit=${r.id}`}>Edit</Link> : ""])} /></Card>
    {can(ctx, "group.manage") && <FormCard id={e ? `e${e.id}` : `new${rows.length}`} title={e ? `Edit ${e.code}` : "Add a company"} action={saveEntityAction.bind(null, e?.id ?? null)} redirectTo="/group/companies" note="Net assets at acquisition are at fair value, in rupees, for the whole company. Goodwill is worked out from these figures.">
      <Inp name="code" label="Code" value={e?.code} required /><Inp name="name" label="Name" value={e?.name} required /><Inp name="ownership" label="Owned %" type="amount" value={e ? Number(e.ownership) : ""} required /><Sel name="method" label="Included by" options={METHOD} value={e?.method ?? "full"} blank={null} />
      <Inp name="currency" label="Its currency" value={e?.currency ?? "PKR"} required /><Inp name="acquiredOn" label="Acquired on" type="date" value={e?.acquiredOn} required /><Inp name="investmentCost" label="Price paid (Rs)" type="amount" value={e ? Number(e.investmentCost) : ""} /><Inp name="netAssetsAcquired" label="Net assets at acquisition (Rs)" type="amount" value={e ? Number(e.netAssetsAcquired) : ""} />
      <Sel name="investmentAccountId" label="Account holding the investment" className="md:col-span-2" options={opts(lk.accounts.filter((a) => a.class === "asset" && !a.isControl))} value={e?.investmentAccountId ?? lk.accounts.find((a) => a.code === "1710")?.id} />
      <Area name="accountMap" label="Account mapping: their code = our code, one to a line. Codes that match ours can be left out." value={e ? Object.entries(e.accountMap).map(([a, b]) => `${a} = ${b}`).join("\n") : ""} hint={"4100 = 4010"} />
    </FormCard>}
  </>);
}
