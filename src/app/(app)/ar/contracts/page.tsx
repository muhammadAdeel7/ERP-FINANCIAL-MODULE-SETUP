import Link from "next/link";
import { getCtx } from "@/lib/session";
import { formLookups, today } from "@/lib/lookups";
import { can } from "@/domain/core/permissions";
import { sum } from "@/domain/money";
import { METHODS, listContracts } from "@/domain/ar/contracts";
import { createContractAction } from "@/app/module-actions";
import { LinesForm } from "@/components/fields";
import { Grid, Inp, Sel, Tbl, opts } from "@/components/kit";
import { Card, Money, PageHeader, Status, fmtDate } from "@/components/ui";

export default async function Contracts() {
  const ctx = await getCtx(), now = today(), [rows, lk] = await Promise.all([listContracts(ctx, now), formLookups(ctx)]), t = (k: "billed" | "recognised" | "remaining" | "liability" | "asset") => <Money value={sum(rows.map((r) => r[k])).toFixed(2)} />;
  return (<>
    <PageHeader title="Revenue contracts" subtitle="Recognise revenue as it is earned, whatever the billing (IFRS 15). Invoices on a contract are held as advances until then." />
    <Card><Tbl head={["Number", "Contract", "Customer", "Ends", "Status", "#Price", "#Billed", "#Earned", "#Still to earn", "#Billed ahead", "#Earned ahead"]} empty="No contracts yet." rows={rows.map((r) => [<Link key="l" className="link code" href={`/ar/contracts/${r.c.id}`}>{r.c.number}</Link>, r.c.name, r.customer, fmtDate(r.c.endDate), <Status key="s" value={r.c.status} />, <Money key="p" value={r.c.price} />, <Money key="b" value={r.billed} />, <Money key="r" value={r.recognised} />, <Money key="m" value={r.remaining} />, <Money key="a" value={r.liability} blankZero />, <Money key="e" value={r.asset} blankZero />])} foot={["", "Total", "", "", "", "", t("billed"), t("recognised"), t("remaining"), t("liability"), t("asset")]} /></Card>
    {can(ctx, "revenue.manage") && <Card className="mt-4" title="New contract"><LinesForm key={rows.length} total={false} accounts={lk.accounts.filter((a) => a.class === "revenue")} columns={[{ key: "description", label: "What is promised", width: "200px" }, { key: "method", label: "Earned", type: "select", width: "200px", options: Object.entries(METHODS).map(([value, label]) => ({ value, label })) }, { key: "standalonePrice", label: "Price on its own", type: "amount" }, { key: "revenueAccountId", label: "Revenue account", type: "account", width: "240px" }, { key: "startDate", label: "From", type: "date" }, { key: "endDate", label: "To", type: "date" }]} blank={{ description: "", method: "", standalonePrice: "", revenueAccountId: "", startDate: "", endDate: "" }} action={createContractAction} submitLabel="Save contract" redirectTo="/ar/contracts/{id}"><div className="p-4"><Grid><Inp name="name" label="Name" required className="md:col-span-2" /><Sel name="customerId" label="Customer" required options={opts(lk.customers)} /><Sel name="projectId" label="Project (if cost measures progress)" options={opts(lk.projects)} /><Inp name="startDate" label="Start" type="date" value={now} required /><Inp name="endDate" label="End" type="date" required /><Inp name="price" label="Total price before tax" type="amount" required /></Grid><p className="mt-2 text-[12px] text-muted">The price is shared over the promises in proportion to what each would sell for on its own. Leave the dates of a line blank to use the contract&apos;s.</p></div></LinesForm></Card>}
  </>);
}
