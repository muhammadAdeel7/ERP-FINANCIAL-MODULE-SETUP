import { AddMany } from "@/components/add-many";
import Link from "next/link";
import { and, asc, eq } from "drizzle-orm";
import { items } from "@/db/schema";
import { getCtx } from "@/lib/session";
import { formLookups, today } from "@/lib/lookups";
import { DOC_KINDS, deliveries, type DocKind } from "@/domain/inv/docs";
import { createStockDocAction } from "@/app/enterprise-actions";
import { SubmitForm } from "@/components/client";
import { AccountField, LinesForm, type Column } from "@/components/fields";
import { Card, Field, Notice, PageHeader } from "@/components/ui";

const HELP: Record<DocKind, string> = {
  opening: "Bring in what you already held when you started. Enter what one unit cost.",
  adjustment: "Correct the quantity of an item. Use a minus sign to take stock out, for example -3 for three damaged units.",
  issue: "Take goods out of stock for the company's own use. They are charged to the expense account at cost.",
  transfer: "Move goods between locations. The cost moves with them. Posted at once.",
  count: "Makes a count sheet of every item kept in stock. After counting, only the differences are posted.",
  landed: "Add freight, customs duty or insurance to the cost of the goods it brought. Post the freight bill to account 5040 first.",
  writedown: "Compare cost with what the goods can be sold for (IAS 2). List every item worth less than its cost: the provision is set to the total needed, so items left out need none.",
};

export default async function NewEntry({ searchParams }: { searchParams: Promise<{ kind?: string }> }) {
  const want = (await searchParams).kind ?? "adjustment", kind = (want in DOC_KINDS ? want : "adjustment") as DocKind, ctx = await getCtx(), lk = await formLookups(ctx);
  const held = await ctx.db.select().from(items).where(and(eq(items.companyId, ctx.companyId), eq(items.stocked, true), eq(items.isActive, true))).orderBy(asc(items.code)), from = kind === "landed" ? await deliveries(ctx) : [];
  const places = (name: string, label: string) => <Field label={label}><select name={name} required className="select" defaultValue={name === "locationId" ? lk.locations[0]?.id ?? "" : ""}><option value="">Choose…</option>{lk.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field>;
  const code = (c: string) => lk.accounts.find((a) => a.code === c)?.id ?? "", acc = (label: string, def: number | string = "") => <Field label={label}><AccountField name="accountId" accounts={lk.accounts.filter((a) => !a.isControl && !(a.code >= "1300" && a.code < "1370"))} defaultValue={def} /></Field>;
  const head = <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
    <Field label={kind === "count" ? "Date counted" : "Date"}><input type="date" name="docDate" required className="input" defaultValue={today()} /></Field>
    {!["landed", "writedown"].includes(kind) && places("locationId", kind === "transfer" ? "From" : "Location")}{kind === "transfer" && places("toLocationId", "To")}
    {kind === "opening" && acc("Account the value comes from")}{kind === "issue" && acc("Charge to")}{(kind === "adjustment" || kind === "count") && acc("Differences go to", code("5050"))}
    {["issue", "adjustment"].includes(kind) && <Field label="Department"><select name="departmentId" className="select" defaultValue=""><option value="">None</option>{lk.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>}
    {kind === "landed" && <><Field label="Delivery"><select name="delivery" required className="select" defaultValue=""><option value="">Choose…</option>{from.map((f) => <option key={f.key} value={f.key}>{f.no}, {f.date}</option>)}</select></Field>
      <Field label="Amount to add, before sales tax"><input name="amount" required inputMode="decimal" className="input num" /></Field><Field label="Share between items by"><select name="method" className="select"><option value="value">Value</option><option value="quantity">Quantity</option></select></Field>{acc("Take the cost from", code("5040"))}</>}
    <Field label="Reason"><input name="reason" required className="input" /></Field>
    {kind === "opening" && <label className="flex items-center gap-2 text-[13px] md:col-span-3"><input type="checkbox" name="alreadyInLedger" />The value is already in the opening balances of the ledger (no journal is posted)</label>}</div>;
  const cols: Column[] = [{ key: "itemId", label: "Item", type: "select", width: "260px", options: held.map((i) => ({ value: String(i.id), label: `${i.code} · ${i.name}` })) }];
  if (kind !== "writedown") cols.push({ key: "quantity", label: "Quantity", type: "amount", width: "120px" });
  if (kind === "opening") cols.push({ key: "unitCost", label: "Cost of one unit", type: "amount", width: "140px" });
  if (kind === "adjustment") cols.push({ key: "unitCost", label: "Cost of one (blank = current cost)", type: "amount", width: "160px" });
  if (kind === "writedown") cols.push({ key: "unitCost", label: "Selling price of one, less costs to sell", type: "amount", width: "200px" });
  const action = createStockDocAction.bind(null, kind);
  return (<>
    <PageHeader title={DOC_KINDS[kind]} subtitle={HELP[kind]} actions={["opening", "adjustment", "issue", "transfer"].includes(kind) && <AddMany kind="stock" />} />
    {held.length === 0 ? <Notice tone="info">No items are kept in stock yet. <Link className="link" href="/items">Open Items</Link>, choose an item and tick &quot;Count and value this item in stock&quot;.</Notice>
      : kind === "landed" && from.length === 0 ? <Notice tone="info">There is no delivery to add a cost to yet. Receive goods on a purchase order, or post a supplier bill for an item kept in stock.</Notice>
      : <Card>{kind === "count" || kind === "landed" ? <SubmitForm action={action.bind(null, [])} submitLabel={kind === "count" ? "Make count sheet" : "Send for approval"} redirectTo="/inv/entries/{id}" className="p-4">{head}</SubmitForm>
        : <LinesForm columns={cols} blank={{ itemId: "", quantity: "", unitCost: "" }} action={saveLines.bind(null, kind)} redirectTo="/inv/entries/{id}" submitLabel={kind === "transfer" ? "Post transfer" : "Send for approval"} total={false}><div className="p-4">{head}</div></LinesForm>}</Card>}
  </>);
}

async function saveLines(kind: DocKind, h: Record<string, string>, lines: Record<string, string>[]) { "use server"; return createStockDocAction(kind, lines, h); }
