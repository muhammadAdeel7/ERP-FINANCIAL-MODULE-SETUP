import { AddMany } from "@/components/add-many";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getCtx } from "@/lib/session";
import { today } from "@/lib/lookups";
import { can } from "@/domain/core/permissions";
import { REGISTERS, derived, getRecord, isRegister, listRecords, recordNames } from "@/domain/registers";
import { approveRecordAction, saveRecordAction } from "@/app/module-actions";
import { ActionButton } from "@/components/client";
import { reportDates } from "@/components/date-range";
import { Files } from "@/components/files";
import { RecordHistory } from "@/components/history";
import { Area, FormCard, Inp, Sel, Tbl, words } from "@/components/kit";
import { Badge, Card, Money, PageHeader, fmtDate } from "@/components/ui";

export default async function RegisterPage({ params, searchParams }: { params: Promise<{ register: string }>; searchParams: Promise<{ edit?: string; status?: string }> }) {
  const { register } = await params, sp = await searchParams, ctx = await getCtx(); if (!isRegister(register)) notFound(); const def = REGISTERS[register], now = today(), [rows, names, d] = await Promise.all([listRecords(ctx, register, sp.status || undefined), recordNames(ctx), reportDates(ctx, {})]);
  const live = await derived(ctx, register, rows.map((x) => x.r), d.from, now), edit = can(ctx, "register.edit"), e = sp.edit ? await getRecord(ctx, register, Number(sp.edit) || 0) : null, brief = def.fields.filter((f) => f.type !== "long").slice(0, 5), base = `/registers/${register}`;
  const due = (r: (typeof rows)[number]["r"]) => { const days = r.dueDate && !def.done.includes(r.status) ? Math.round((Date.parse(r.dueDate) - Date.parse(now)) / 86400000) : null; return <>{fmtDate(r.dueDate)}{def.warn != null && days != null && days <= def.warn && <> <Badge tone={days < 0 ? "bad" : "warn"}>{days < 0 ? `${-days} days late` : days === 0 ? "today" : `in ${days} days`}</Badge></>}</>; };
  return (<>
    <PageHeader title={def.title} subtitle={def.subtitle} actions={<><a className="btn" href={`${base}/export`}>CSV</a><AddMany kind={`reg:${register}`} /></>} />
    <div className="mb-3 flex flex-wrap gap-3 text-[13px]">{["", ...def.statuses].map((s) => <Link key={s} className={(sp.status ?? "") === s ? "font-semibold" : "link"} href={s ? `${base}?status=${encodeURIComponent(s)}` : base}>{s || "all"}</Link>)}</div>
    <Card><Tbl head={[def.titleLabel ?? "Name", ...brief.map((f) => (f.type === "number" ? `#${f.label}` : f.label)), ...(def.amountLabel ? [`#${def.amountLabel}`] : []), ...(live ? [live.label] : []), ...(def.dueLabel ? [def.dueLabel] : []), "Status", ""]} empty={`No entries yet. Add the first ${def.one} below.`}
      rows={rows.map(({ r }) => [r.title, ...brief.map((f) => (f.type === "date" ? fmtDate(r.data[f.key]) : names.show(f, r.data[f.key]))), ...(def.amountLabel ? [r.amount ? <Money key="a" value={r.amount} /> : ""] : []), ...(live ? [<span key="v" className={live.of.get(r.id)?.bad ? "text-bad" : ""}>{live.of.get(r.id)?.text}</span>] : []), ...(def.dueLabel ? [due(r)] : []), <span key="s" className="flex flex-wrap gap-1"><Badge tone={def.done.includes(r.status) ? "neutral" : "good"}>{r.status}</Badge>{def.approve && (r.approvedBy ? <Badge tone="info">approved</Badge> : <Badge tone="warn">needs approval</Badge>)}</span>, <span key="x" className="flex justify-end gap-2">{def.approve && !r.approvedBy && can(ctx, "register.approve") && r.createdBy !== ctx.userId && <ActionButton variant="primary" action={approveRecordAction.bind(null, r.id)}>Approve</ActionButton>}<Link className="link" href={`${base}?edit=${r.id}#entry`}>{edit ? "Open" : "View"}</Link></span>])} /></Card>
    {(edit || e) && <div id="entry"><FormCard id={e ? `e${e.id}-${e.status}` : `new${rows.length}`} title={e ? e.title : `Add ${/^[aeiou]/.test(def.one) ? "an" : "a"} ${def.one}`} action={saveRecordAction.bind(null, register, e?.id ?? null)} redirectTo={base} actions={e && <Link className="link text-[13px]" href={base}>Add new instead</Link>} note={def.approve ? "Someone else must approve this entry, and again after any change." : def.repeats ? "When a repeating entry is finished, the next one is added automatically." : undefined}>
      <Inp name="title" label={def.titleLabel ?? "Name"} value={e?.title} required className="md:col-span-2" />{def.dueLabel && <Inp name="dueDate" label={def.dueLabel} type="date" value={e?.dueDate} />}{def.amountLabel && <Inp name="amount" label={def.amountLabel} type="amount" value={e?.amount} />}<Sel name="status" label="Status" blank={null} options={words(def.statuses).map((o) => ({ ...o, value: o.value }))} value={e?.status ?? def.statuses[0]} />
      {def.fields.map((f) => f.type === "long" ? <Area key={f.key} name={f.key} label={f.label} value={e?.data[f.key]} required={f.required} /> : f.options || (f.type && names.lists[f.type]) ? <Sel key={f.key} name={f.key} label={f.label} required={f.required} value={e?.data[f.key]} options={f.options ? f.options.map((o) => ({ value: o, label: o })) : names.lists[f.type!].map((o) => ({ value: o.id, label: o.name }))} /> : <Inp key={f.key} name={f.key} label={f.label} required={f.required} type={f.type === "date" ? "date" : f.type === "number" ? "amount" : "text"} value={e?.data[f.key]} />)}
    </FormCard></div>}
    {e && <><Files ctx={ctx} entity="register_record" id={e.id} /><RecordHistory ctx={ctx} entity="register_record" id={e.id} /></>}
  </>);
}
