import Link from "next/link";
import { getCtx } from "@/lib/session";
import { today } from "@/lib/lookups";
import { can } from "@/domain/core/permissions";
import { KIND_LABEL, listSchedules, maturityAnalysis, type ScheduleKind } from "@/domain/schedules";
import { monthEnd } from "@/domain/core/dates";
import { D, sum } from "@/domain/money";
import { postDueAction, reclassAction } from "@/app/enterprise-actions";
import { ActionButton, SubmitForm } from "@/components/client";
import { Badge, Card, EmptyRow, Field, Money, PageHeader, Stat, fmtDate } from "@/components/ui";

const TABS: { key: string; label: string; kinds: ScheduleKind[] }[] = [
  { key: "prepaid", label: "Prepaids and deferred revenue", kinds: ["prepaid", "deferred_revenue"] }, { key: "lease", label: "Leases", kinds: ["lease"] }, { key: "loan", label: "Loans and deposits", kinds: ["loan", "deposit"] },
];
const SUB: Record<string, string> = {
  prepaid: "Costs paid ahead and revenue billed ahead, moved to profit or loss a month at a time.", lease: "Right-of-use assets and lease liabilities under IFRS 16: interest, payments and depreciation.", loan: "Bank borrowings with their instalments, and term deposits with their profit.",
};

export default async function Schedules({ searchParams }: { searchParams: Promise<{ kind?: string }> }) {
  const ctx = await getCtx(), tab = await searchParams.then(({ kind }) => TABS.find((t) => t.key === kind) ?? TABS[0]);
  const now = today(), rows = await listSchedules(ctx, tab.kinds, now), edit = can(ctx, "schedule.manage"), due = sum(rows.map((r) => r.due)).toNumber();
  const debt = tab.key !== "prepaid", mat = debt ? (await maturityAnalysis(ctx, now)).filter((m) => tab.kinds.includes(m.kind)) : [];
  return (<>
    <PageHeader title={tab.label} subtitle={SUB[tab.key]} actions={edit && <>
      {due > 0 && <ActionButton action={postDueAction.bind(null, now, undefined)} confirm="Post every entry due up to today, for all schedules?">Post due entries</ActionButton>}
      {tab.kinds.map((k) => <Link key={k} className="btn btn-primary" href={`/gl/schedules/new?kind=${k}`}>New {KIND_LABEL[k].toLowerCase()}</Link>)}</>} />
    <nav className="mb-4 flex gap-4 text-[13px]" aria-label="Kinds of schedule">{TABS.map((t) => <Link key={t.key} href={`?kind=${t.key}`} aria-current={t === tab ? "page" : undefined} className={t === tab ? "font-semibold text-navy" : "link"}>{t.label}</Link>)}</nav>
    <div className="mb-4 grid grid-cols-1 gap-3 md:grid-cols-3">
      {tab.kinds.map((k) => <Stat key={k} label={`${KIND_LABEL[k]}: balance now`} value={<Money value={sum(rows.filter((r) => r.s.kind === k).map((r) => r.balance)).toFixed(2)} />} hint={`${rows.filter((r) => r.s.kind === k && r.s.status === "active").length} active`} />)}
      <Stat label="Entries due to post" value={due} />
    </div>
    <Card actions={<a className="link text-[12.5px]" href={`/export/schedules?kind=${tab.key}`}>Export CSV</a>} title="Schedules"><div className="overflow-x-auto"><table className="table">
      <thead><tr><th>Number</th><th>Name</th><th>Type</th><th>Runs</th><th className="num">Start amount</th><th className="num">Balance</th>{debt && <th className="num">Due within a year</th>}<th>Posted</th><th>Next entry</th><th>Status</th></tr></thead>
      <tbody>{rows.length === 0 && <EmptyRow cols={10}>None yet. Use the buttons above to add the first one.</EmptyRow>}
        {rows.map((r) => <tr key={r.s.id}><td><Link className="link code" href={`/gl/schedules/${r.s.id}`}>{r.s.number}</Link></td><td>{r.s.name}{r.party && <div className="text-[12px] text-muted">{r.party}</div>}</td><td>{KIND_LABEL[r.s.kind]}</td>
          <td className="whitespace-nowrap">{fmtDate(r.s.startDate)} to {fmtDate(r.s.endDate)}</td><td className="num"><Money value={r.s.amount} /></td><td className="num"><Money value={r.balance} /></td>{debt && <td className="num">{r.s.kind === "deposit" ? "" : <Money value={r.current} />}</td>}
          <td>{r.posted} of {r.total}</td><td className="whitespace-nowrap">{r.next ? fmtDate(r.next.dueDate) : "—"} {r.due > 0 && <Badge tone="warn">{r.due} due</Badge>}</td><td><Badge tone={r.s.status === "active" ? "good" : "neutral"}>{r.s.status}</Badge></td></tr>)}</tbody></table></div></Card>
    {mat.some((m) => !D(m.total).isZero()) && <Card className="mt-4" title="Payments still to make, by when they fall due"><table className="table"><thead><tr><th /><th className="num">Within 1 year</th><th className="num">1 to 5 years</th><th className="num">After 5 years</th><th className="num">Total</th></tr></thead>
      <tbody>{mat.map((m) => <tr key={m.kind}><td>{KIND_LABEL[m.kind]}s, before discounting</td><td className="num"><Money value={m.within1} /></td><td className="num"><Money value={m.from1to5} /></td><td className="num"><Money value={m.after5} /></td><td className="num"><Money value={m.total} /></td></tr>)}</tbody></table></Card>}
    {edit && debt && rows.length > 0 && <Card className="mt-4" title="Current portion at month end"><SubmitForm action={reclassAction} submitLabel="Post current portion" className="p-4">
      <p className="mb-3 text-[13px] text-muted">Moves the part of leases and long-term loans due within 12 months to current liabilities for the balance sheet. It is set to reverse the next day.</p>
      <Field label="Month end" className="max-w-[200px]"><input type="date" name="date" className="input" required defaultValue={monthEnd(now)} /></Field></SubmitForm></Card>}
  </>);
}
