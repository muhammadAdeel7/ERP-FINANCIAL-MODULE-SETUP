import Link from "next/link";
import { getCtx } from "@/lib/session";
import { today } from "@/lib/lookups";
import { can } from "@/domain/core/permissions";
import { cashAccounts, listCounts } from "@/domain/cm/treasury";
import { countCashAction } from "@/app/module-actions";
import { FormCard, Inp, Sel, Tbl } from "@/components/kit";
import { Badge, Card, Money, Notice, PageHeader, fmtDate } from "@/components/ui";

export default async function CashCount() {
  const ctx = await getCtx(), [accounts, rows] = await Promise.all([cashAccounts(ctx), listCounts(ctx)]);
  return (<>
    <PageHeader title="Cash counts" subtitle="Count cash in hand and petty cash, compare it with the ledger and record any shortage or surplus." />
    <Card><Tbl head={["Date", "Cash box", "Counted by", "#Ledger", "#Counted", "#Difference", "", "Explanation", ""]} empty="No counts yet." rows={rows.map(({ r }) => [fmtDate(r.dueDate), r.title, r.data.countedBy, <Money key="b" value={r.data.book} />, <Money key="c" value={r.amount} />, <Money key="d" value={r.data.difference} blankZero />, <Badge key="s" tone={r.status === "agreed" ? "good" : "warn"}>{r.status}</Badge>, r.data.explanation, r.data.journalId ? <Link key="j" className="link" href={`/gl/journals/${r.data.journalId}`}>Entry</Link> : ""])} /></Card>
    {can(ctx, "cm.manage") && (accounts.length ? <FormCard id={String(rows.length)} title="Record a count" action={countCashAction} submit="Save and post any difference" note="A shortage or surplus posts to 6340 Miscellaneous expenses."><Sel name="bankAccountId" label="Cash box" required options={accounts.map(({ b }) => ({ value: b.id, label: b.name }))} /><Inp name="date" label="Date" type="date" value={today()} required /><Inp name="counted" label="Amount counted" type="amount" required /><Inp name="countedBy" label="Counted by" value={ctx.user.name} required /><Inp name="explanation" label="Reason for any difference" className="md:col-span-4" /></FormCard> : <div className="mt-4"><Notice>Add a cash or petty cash account under Bank accounts first, using ledger account 1010 or 1020.</Notice></div>)}
  </>);
}
