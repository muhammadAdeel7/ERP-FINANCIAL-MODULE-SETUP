import Link from "next/link";
import { getCtx } from "@/lib/session";
import { formLookups } from "@/lib/lookups";
import { REGISTERS, REGISTER_LIMIT, register, type RegisterKind } from "@/domain/statements";
import { DateRange, reportDates } from "@/components/date-range";
import { Card, Empty, EmptyRow, Field, Money, Notice, PageHeader, fmtDate } from "@/components/ui";

export default async function Registers({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; kind?: string; id?: string }> }) {
  const sp = await searchParams, ctx = await getCtx(), lk = await formLookups(ctx), { from, to } = await reportDates(ctx, sp), kind = (sp.kind && sp.kind in REGISTERS ? sp.kind : "journal") as RegisterKind;
  const opts = kind === "bank" ? lk.accounts.filter((a) => /^10/.test(a.code)) : kind === "detail" ? lk.accounts : kind === "customer" ? lk.customers : kind === "supplier" ? lk.vendors : [], pick = opts.find((o) => String(o.id) === sp.id), need = ["bank", "customer", "supplier"].includes(kind), party = kind === "customer" || kind === "supplier";
  const r = need && !pick ? null : await register(ctx, kind, { from, to, accountId: party ? null : pick?.id, partyId: party ? pick?.id : null }), q = new URLSearchParams({ kind, from, to, ...(pick ? { id: String(pick.id) } : {}) });
  return (<>
    <PageHeader title={REGISTERS[kind]} subtitle="Every posted entry, line by line, with a link to its journal." actions={r && <a className="btn" href={`/export/register?${q}`}>Export CSV</a>} />
    <nav className="mb-4 flex flex-wrap gap-4 text-[13px]" aria-label="Registers">{Object.entries(REGISTERS).map(([k, l]) => <Link key={k} href={`?kind=${k}&from=${from}&to=${to}`} aria-current={k === kind ? "page" : undefined} className={k === kind ? "font-semibold text-navy" : "link"}>{l}</Link>)}</nav>
    <DateRange key={kind} from={from} to={to}><input type="hidden" name="kind" value={kind} />{kind !== "journal" && <Field label={party ? (kind === "customer" ? "Customer" : "Supplier") : "Account"}><select name="id" className="select" defaultValue={pick?.id ?? ""}><option value="">{need ? "Choose…" : "All accounts"}</option>{opts.map((o) => <option key={o.id} value={o.id}>{o.code} · {o.name}</option>)}</select></Field>}</DateRange>
    {r?.truncated && <div className="mb-4"><Notice>Only the first {REGISTER_LIMIT.toLocaleString("en")} lines are shown. Shorten the dates, or export for more.</Notice></div>}
    <Card title={pick?.name}>{!r ? <Empty>Choose {kind === "bank" ? "an account" : `a ${kind}`} and run the report.</Empty> : <div className="overflow-x-auto"><table className="table"><thead><tr><th>Date</th><th>Journal</th><th>Document</th><th>Account</th><th>Description</th><th className="num">Debit</th><th className="num">Credit</th>{r.running && <th className="num">Balance</th>}</tr></thead><tbody>
      {r.running && <tr className="font-medium"><td colSpan={7}>Opening balance</td><td className="num"><Money value={r.opening} /></td></tr>}{r.lines.length === 0 && <EmptyRow cols={8}>No entries between these dates.</EmptyRow>}
      {r.lines.map((l, i) => <tr key={i}><td className="whitespace-nowrap">{fmtDate(l.date)}</td><td><Link className="link code" href={`/gl/journals/${l.journalId}`}>{l.number}</Link></td><td className="code">{l.docNo}</td><td><span className="code text-muted">{l.code}</span> {l.account}</td><td>{l.line || l.journal}{l.party && !party && <div className="text-[12px] text-muted">{l.party}</div>}</td><td className="num"><Money value={l.debit} blankZero /></td><td className="num"><Money value={l.credit} blankZero /></td>{r.running && <td className="num"><Money value={l.balance} /></td>}</tr>)}</tbody>
      <tfoot><tr><td colSpan={5}>Total</td><td className="num"><Money value={r.debit} /></td><td className="num"><Money value={r.credit} /></td>{r.running && <td className="num"><Money value={r.closing} /></td>}</tr></tfoot></table></div>}</Card>
  </>);
}
