import Link from "next/link";
import type { fixedAssets } from "@/db/schema";
import type { Ctx } from "@/domain/core/context";
import { D, formatMoney } from "@/domain/money";
import { formLookups, today } from "@/lib/lookups";
import { listCategories } from "@/domain/fa/assets";
import { eventsOf, usageOf } from "@/domain/fa/events";
import { changeValueAction, reclassifyAction, splitAssetAction, transferAssetAction, usageAction } from "@/app/module-actions";
import { can } from "@/domain/core/permissions";
import { FormCard, Inp, Sel, Tbl, opts } from "@/components/kit";
import { Card, Money, fmtDate } from "@/components/ui";

const KIND: Record<string, string> = { revalue: "Revalued", impair: "Impaired", restore: "Impairment restored", transfer: "Moved", reclass: "New category", split: "Split" };
/** What has happened to an asset since it was added, and the forms to change its value, place, category or size. */
export async function AssetChanges({ ctx, a }: { ctx: Ctx; a: typeof fixedAssets.$inferSelect }) {
  const [events, usage, lk, cats] = await Promise.all([eventsOf(ctx, a.id), usageOf(ctx, a.id), formLookups(ctx), listCategories(ctx)]), now = today(), key = String(events.length), nbv = D(a.cost).minus(a.accumulatedDepr).toFixed(2), date = <Inp name="date" label="Date" type="date" value={now} required />, reason = <Inp name="reason" label="Reason" required />;
  return (<>
    {events.length > 0 && <Card className="mt-4" title="Changes"><Tbl head={["Date", "What", "Note", "#Cost", "#Depreciation", ""]} empty="" rows={events.map(({ e }) => [fmtDate(e.eventDate), KIND[e.kind], e.note ?? "", <Money key="c" value={e.costChange} blankZero />, <Money key="d" value={e.deprChange} blankZero />, e.journalId ? <Link key="j" className="link" href={`/gl/journals/${e.journalId}`}>Entry</Link> : ""])} /></Card>}
    {a.method === "units" && <Card className="mt-4" title="Output"><Tbl head={["Month", "#Units"]} empty="No output recorded yet. Depreciation needs each month's figure." rows={usage.map((u) => [u.period, Number(u.units)])} /></Card>}
    {a.status !== "retired" && can(ctx, "fa.manage") && <>
      {a.method === "units" && <FormCard id={`u${usage.length}`} title="Record output" action={usageAction.bind(null, a.id)}><Sel name="periodId" label="Month" required options={lk.periods.map((p) => ({ value: p.id, label: p.name }))} /><Inp name="units" label="Units made or used" type="amount" required /></FormCard>}
      <FormCard id={`v${key}`} title="Change the value" action={changeValueAction.bind(null, a.id)} submit="Save and post" note={`Book value now is Rs ${formatMoney(nbv)}. A revaluation gain goes to revaluation surplus; a loss first uses up that surplus, then goes to 6420. Depreciation is then spread over the months left.`}><Sel name="kind" label="What" blank={null} value="revalue" options={[{ value: "revalue", label: "Revalue to fair value" }, { value: "impair", label: "Impair (recoverable amount is lower)" }, { value: "restore", label: "Restore an earlier impairment" }]} />{date}<Inp name="newValue" label="New book value" type="amount" required />{reason}</FormCard>
      <FormCard id={`t${key}`} title="Move to another department, place or person" action={transferAssetAction.bind(null, a.id)}>{date}<Sel name="departmentId" label="Department" options={opts(lk.departments)} value={a.departmentId} /><Sel name="locationId" label="Location" options={opts(lk.locations)} value={a.locationId} /><Inp name="custodian" label="Custodian" value={a.custodian} />{reason}</FormCard>
      <FormCard id={`c${key}`} title="Move to another category" action={reclassifyAction.bind(null, a.id)}>{date}<Sel name="categoryId" label="New category" required options={cats.filter((c) => c.isActive && c.id !== a.categoryId).map((c) => ({ value: c.id, label: `${c.code} · ${c.name}` }))} />{reason}</FormCard>
      <FormCard id={`s${key}`} title="Split off a part" action={splitAssetAction.bind(null, a.id)} submit="Split" redirectTo="/fa/assets/{id}" note="The part takes its share of depreciation and residual value, and becomes an asset of its own.">{date}<Inp name="cost" label="Cost of the part" type="amount" required /><Inp name="description" label="Description of the part" required /><Inp name="tagNo" label="Its tag number" /></FormCard></>}
  </>);
}
