import { getCtx } from "@/lib/session";
import { formLookups, today } from "@/lib/lookups";
import { can } from "@/domain/core/permissions";
import { FREQUENCY, type Frequency } from "@/domain/gl/recurring";
import { listRecurringInvoices } from "@/domain/ar/recurring";
import { runRecurringInvoicesAction, saveRecurringInvoiceAction, setRecurringInvoiceAction } from "@/app/module-actions";
import { ActionButton } from "@/components/client";
import { LinesForm } from "@/components/fields";
import { Grid, Inp, Sel, Tbl, opts } from "@/components/kit";
import { Badge, Card, Money, PageHeader, fmtDate } from "@/components/ui";

export default async function RecurringInvoices() {
  const ctx = await getCtx(), now = today(), [rows, lk] = await Promise.all([listRecurringInvoices(ctx), formLookups(ctx)]), edit = can(ctx, "ar.post"), due = rows.filter(({ r }) => r.isActive && r.nextDate <= now).length;
  return (<>
    <PageHeader title="Recurring invoices" subtitle="Invoices that repeat, such as rent and subscriptions. Each becomes a draft with today's tax rules, for you to check and post." actions={edit && due > 0 && <ActionButton variant="primary" action={runRecurringInvoicesAction}>Create {due} due now</ActionButton>} />
    <Card><Tbl head={["Name", "Customer", "Repeats", "Next", "Ends", "#Before tax", "Status", ""]} empty="No recurring invoices yet." rows={rows.map(({ r, customer }) => [r.name, customer, FREQUENCY[r.frequency as Frequency], <>{fmtDate(r.nextDate)}{r.isActive && r.nextDate <= now && <> <Badge tone="warn">due</Badge></>}</>, r.endDate ? fmtDate(r.endDate) : "No end", <Money key="m" value={r.lines.reduce((a, l) => a + Number(l.quantity) * Number(l.unitPrice), 0).toFixed(2)} />, <Badge key="s" tone={r.isActive ? "good" : "neutral"}>{r.isActive ? "active" : "stopped"}</Badge>, edit ? <ActionButton key="p" action={setRecurringInvoiceAction.bind(null, r.id, !r.isActive)}>{r.isActive ? "Pause" : "Resume"}</ActionButton> : ""])} /></Card>
    {edit && <Card className="mt-4" title="New recurring invoice"><LinesForm key={rows.length} columns={[{ key: "itemId", label: "Item (optional)", type: "select", width: "220px", options: opts(lk.items).map((o) => ({ value: String(o.value), label: o.label })) }, { key: "description", label: "Description", width: "240px" }, { key: "quantity", label: "Quantity", type: "amount" }, { key: "unitPrice", label: "Price", type: "amount" }]} blank={{ itemId: "", description: "", quantity: "1", unitPrice: "" }} action={saveRecurringInvoiceAction} submitLabel="Save" redirectTo="/ar/recurring"><div className="p-4"><Grid><Inp name="name" label="Name" required hint="Office rent, Karachi" /><Sel name="customerId" label="Customer" required options={opts(lk.customers)} /><Sel name="frequency" label="Repeats" blank={null} value="monthly" options={Object.entries(FREQUENCY).map(([value, label]) => ({ value, label }))} /><Inp name="nextDate" label="First invoice" type="date" value={now} required /><Inp name="endDate" label="Last date (optional)" type="date" /><Sel name="locationId" label="Location" options={opts(lk.locations)} /><Sel name="projectId" label="Project" options={opts(lk.projects)} /></Grid></div></LinesForm></Card>}
  </>);
}
