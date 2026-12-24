import Link from "next/link";
import { notFound } from "next/navigation";
import { getCtx } from "@/lib/session";
import { formLookups, today } from "@/lib/lookups";
import { can } from "@/domain/core/permissions";
import { KIND_LABEL, getSchedule } from "@/domain/schedules";
import { D } from "@/domain/money";
import { postDueAction, terminateScheduleAction } from "@/app/enterprise-actions";
import { ActionButton, SubmitForm } from "@/components/client";
import { Files } from "@/components/files";
import { RecordHistory } from "@/components/history";
import { Badge, Card, Field, Money, PageHeader, Stat, fmtDate } from "@/components/ui";

const END: Record<string, string> = { prepaid: "Refund received (Rs, 0 if none)", deferred_revenue: "Refund to the customer (Rs, 0 if none)", lease: "Termination payment (Rs, 0 if none)", loan: "Amount paid to settle (blank = balance)", deposit: "Amount received (blank = deposit and accrued profit)" };

export default async function SchedulePage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id), ctx = await getCtx(), data = await getSchedule(ctx, id || 0); if (!data) notFound();
  const { s, lines, position: p, party } = data, now = today(), edit = can(ctx, "schedule.manage") && s.status === "active", due = lines.filter((x) => !x.l.journalId && x.l.dueDate <= now).length, lk = edit ? await formLookups(ctx) : null;
  const cols = (["payment", "principal", "interest", "depreciation"] as const).filter((k) => lines.some((x) => !D(x.l[k]).isZero()));
  return (<>
    <PageHeader title={`${KIND_LABEL[s.kind]} ${s.number}`} subtitle={<>{s.name}{party && ` · ${party}`}{s.reference && ` · ${s.reference}`} · <Badge tone={s.status === "active" ? "good" : "neutral"}>{s.status}</Badge></>}
      actions={edit && due > 0 && <ActionButton variant="primary" action={postDueAction.bind(null, now, id)}>Post {due} due</ActionButton>} />
    <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
      <Stat label={s.kind === "lease" ? "Liability at start" : "Amount"} value={<Money value={s.amount} />} hint={`${fmtDate(s.startDate)} to ${fmtDate(s.endDate)}`} /><Stat label="Balance now" value={<Money value={p.balance} />} hint={`${p.posted} of ${lines.length} entries posted`} />
      {D(s.annualRate).gt(0) && <Stat label="Interest to date" value={<Money value={p.interest} />} hint={`${D(s.annualRate).toString()}% a year`} />}
      {s.kind === "lease" && <Stat label="Right-of-use asset, net" value={<Money value={s.status === "active" ? D(String(s.terms.asset)).minus(p.depreciation).toFixed(2) : 0} />} hint={<>Cost <Money value={String(s.terms.asset)} /></>} />}
    </div>
    {(s.journalId || s.closingJournalId) && <p className="mb-4 text-[13px]">{s.journalId && <Link className="link" href={`/gl/journals/${s.journalId}`}>Opening entry</Link>}{s.closingJournalId && <> · <Link className="link" href={`/gl/journals/${s.closingJournalId}`}>Closing entry, {fmtDate(s.closedOn)}</Link></>}</p>}
    <Card title="Entries"><div className="max-h-[560px] overflow-auto"><table className="table"><thead><tr><th>#</th><th>Date</th>{cols.map((c) => <th key={c} className="num">{c[0].toUpperCase() + c.slice(1)}</th>)}<th className="num">Balance after</th><th>Journal</th></tr></thead>
      <tbody>{lines.map(({ l, journal }) => <tr key={l.id}><td className="text-muted">{l.seq}</td><td>{fmtDate(l.dueDate)}</td>{cols.map((c) => <td key={c} className="num"><Money value={l[c]} blankZero /></td>)}<td className="num"><Money value={l.balance} /></td>
        <td>{l.journalId ? <Link className="link code" href={`/gl/journals/${l.journalId}`}>{journal}</Link> : s.status === "terminated" ? <span className="text-muted">Not needed</span> : l.dueDate <= now ? <Badge tone="warn">due</Badge> : ""}</td></tr>)}</tbody></table></div></Card>
    {edit && lk && <Card className="mt-4" title="End early"><SubmitForm action={terminateScheduleAction.bind(null, id)} submitLabel="End and post" className="p-4"><div className="grid grid-cols-1 gap-3 md:grid-cols-4">
      <Field label="Date"><input type="date" name="date" className="input" required defaultValue={now} /></Field><Field label={END[s.kind]}><input name="amount" inputMode="decimal" className="input num" /></Field>
      <Field label="Bank account"><select name="bankAccountId" className="select">{lk.banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field><Field label="Reason"><input name="reason" className="input" required /></Field></div></SubmitForm></Card>}
    <Files ctx={ctx} entity="schedule" id={id} /><RecordHistory ctx={ctx} entity="schedule" id={id} />
  </>);
}
