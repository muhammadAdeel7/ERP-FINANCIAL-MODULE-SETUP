import { AddMany } from "@/components/add-many";
import { getCtx } from "@/lib/session";
import { formLookups } from "@/lib/lookups";
import { can } from "@/domain/core/permissions";
import { listBoms } from "@/domain/inv/manufacturing";
import { saveBomAction } from "@/app/module-actions";
import { LinesForm } from "@/components/fields";
import { Grid, Inp, Sel, Tbl, opts } from "@/components/kit";
import { Card, Money, PageHeader } from "@/components/ui";

export default async function Boms() {
  const ctx = await getCtx(), [rows, lk] = await Promise.all([listBoms(ctx), formLookups(ctx)]), stocked = opts(lk.items.filter((i) => i.stocked)), n = (v: string) => Number(v).toLocaleString("en-US", { maximumFractionDigits: 4 });
  return (<>
    <PageHeader title="Bills of materials" subtitle="What goes into each product you make, and what one unit should cost." actions={<AddMany kind="boms" />} />
    <Card><Tbl head={["Product", "Version", "Materials in a batch", "#Batch makes", "#Material", "#Labour", "#Overhead", "#Standard cost of one"]} empty="No bills of materials yet." rows={rows.map((r) => [`${r.code} · ${r.item}`, r.b.version, r.lines.map((l) => `${n(l.l.quantity)} ${l.item}${Number(l.l.scrapPercent) ? ` (+${Number(l.l.scrapPercent)}% scrap)` : ""}`).join(", "), n(r.b.outputQty), <Money key="m" value={r.std.material} />, <Money key="l" value={r.std.labour} />, <Money key="o" value={r.std.overhead} />, <Money key="u" value={r.std.unit} />])} /></Card>
    {can(ctx, "mfg.manage") && <Card className="mt-4" title="New bill of materials, or a new version"><LinesForm key={rows.map((r) => r.b.id).join()} total={false} columns={[{ key: "itemId", label: "Material", type: "select", width: "260px", options: stocked.map((o) => ({ value: String(o.value), label: o.label })) }, { key: "quantity", label: "Quantity in a batch", type: "amount" }, { key: "scrapPercent", label: "Normal scrap %", type: "amount" }, { key: "standardCost", label: "Standard cost of one", type: "amount" }]} blank={{ itemId: "", quantity: "", scrapPercent: "", standardCost: "" }} action={saveBomAction} submitLabel="Save" redirectTo="/mfg/boms"><div className="p-4"><Grid><Sel name="itemId" label="Product made" required options={stocked} /><Inp name="outputQty" label="Units in a batch" type="amount" value="1" required /><Inp name="labourHours" label="Labour hours in a batch" type="amount" /><Inp name="labourRate" label="Pay for an hour" type="amount" /><Inp name="overheadRate" label="Overhead for a labour hour" type="amount" /></Grid><p className="mt-2 text-[12px] text-muted">Saving a product again makes a new version. Leave the standard cost blank for a material you also make: its own bill of materials is used.</p></div></LinesForm></Card>}
  </>);
}
