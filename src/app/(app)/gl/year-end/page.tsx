import Link from "next/link";
import { getCtx } from "@/lib/session";
import { today } from "@/lib/lookups";
import { can } from "@/domain/core/permissions";
import { yearEndStatus } from "@/domain/close";
import { addNextYearAction, closeYearAction, undoYearEndAction } from "@/app/enterprise-actions";
import { ActionButton } from "@/components/client";
import { Badge, Card, Money, Notice, PageHeader, fmtDate } from "@/components/ui";

export default async function YearEnd() {
  const ctx = await getCtx(), rows = await yearEndStatus(ctx), edit = can(ctx, "yearend.close"), now = today();
  return (<>
    <PageHeader title="Year-end" subtitle="Moves the year's profit to retained earnings and starts the new year with income and expenses at nil." actions={edit && <ActionButton action={addNextYearAction} confirm="Add the next fiscal year with twelve open months?">Add next fiscal year</ActionButton>} />
    <Card><table className="table"><thead><tr><th>Fiscal year</th><th>Dates</th><th className="num">Profit after tax</th><th>Status</th><th /></tr></thead><tbody>{rows.map(({ fy, profit, close }) => <tr key={fy.id}><td className="font-medium">{fy.code}</td><td>{fmtDate(fy.startDate)} to {fmtDate(fy.endDate)}</td><td className="num"><Money value={profit} /></td>
      <td>{close ? <><Badge tone="good">closed</Badge> <Link className="link code" href={`/gl/journals/${close.c.journalId}`}>{close.journal}</Link> by {close.by}</> : fy.endDate >= now ? <span className="text-muted">Still running</span> : <Badge tone="warn">ready to close</Badge>}</td>
      <td className="text-right">{edit && (close ? <ActionButton variant="danger" action={undoYearEndAction.bind(null, fy.id)} prompt="Why does this year need to be adjusted? (at least 10 characters)">Undo</ActionButton> : <ActionButton variant="primary" disabled={fy.endDate >= now} action={closeYearAction.bind(null, fy.id)} confirm={`Close ${fy.code} and move its profit to retained earnings?`}>Close year</ActionButton>)}</td></tr>)}</tbody></table></Card>
    <div className="mt-4"><Notice tone="info">Before closing: close the first eleven months, post everything in the last month and leave it open. Close the last month afterwards. Reports for the year still show its profit; undo the close if auditors ask for an adjustment.</Notice></div>
  </>);
}
