import Link from "next/link";
import { getCtx } from "@/lib/session";
import { formLookups } from "@/lib/lookups";
import { DomainError } from "@/domain/core/errors";
import { CLASSES, COLUMNS, MEASURE, ROWS, cleanDef, getReport, listReports, runReport } from "@/domain/report-builder";
import { deleteReportAction, saveReportAction } from "@/app/module-actions";
import { ActionButton } from "@/components/client";
import { reportDates } from "@/components/date-range";
import { FormCard, Grid, Inp, Sel, Tbl, opts } from "@/components/kit";
import { Card, Notice, PageHeader } from "@/components/ui";

export default async function Builder({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await getCtx(), sp = await searchParams, [d, lk, saved] = await Promise.all([reportDates(ctx, sp as { from?: string; to?: string }), formLookups(ctx), listReports(ctx)]), open = sp.report ? await getReport(ctx, Number(sp.report) || 0) : null, asked = !!open || !!sp.rows;
  let problem = "", def = open?.definition ?? cleanDef({ classes: ["revenue", "cost_of_sales", "operating_expense"], columns: "month", measure: "income" }), r = null;
  try { if (!open && sp.rows) def = cleanDef({ ...sp, classes: [sp.classes ?? []].flat() }); if (asked) r = await runReport(ctx, def, d.from, d.to); } catch (e) { if (!(e instanceof DomainError)) throw e; problem = e.message; }
  const q = new URLSearchParams({ from: d.from, to: d.to }); for (const [k, v] of Object.entries(def)) if (v && !Array.isArray(v)) q.set(k, String(v)); q.set("classes", def.classes.join(",")); const show = (v: string) => (Number(v) === 0 ? "" : Number(v).toLocaleString("en-US", { minimumFractionDigits: r?.places, maximumFractionDigits: r?.places }));
  return (<>
    <PageHeader title="Report builder" subtitle="Design your own report from the ledger: choose the rows, the columns and what to add up. Save it to use again." actions={r && <a className="btn" href={`/reports/builder/export?${q}`}>CSV</a>} />
    {saved.length > 0 && <Card className="mb-4" title="Saved reports"><Tbl head={["Report", "Saved by", ""]} empty="" rows={saved.map((s) => [<Link key="l" className="link" href={`?report=${s.r.id}&from=${d.from}&to=${d.to}`}>{s.r.name}</Link>, s.by ?? "", s.r.createdBy === ctx.userId || ctx.role === "admin" ? <ActionButton key="d" variant="danger" action={deleteReportAction.bind(null, s.r.id)} confirm={`Delete the report "${s.r.name}"?`} redirectTo="/reports/builder">Delete</ActionButton> : ""])} /></Card>}
    <Card title="Design"><form key={q.toString()} className="p-4"><Grid><Sel name="rows" label="Rows" blank={null} options={ROWS} value={def.rows} /><Sel name="columns" label="Columns" blank={null} options={COLUMNS} value={def.columns} /><Sel name="measure" label="Add up" blank={null} options={MEASURE} value={def.measure} className="md:col-span-2" /><Inp name="from" label="From" type="date" value={d.from} /><Inp name="to" label="To" type="date" value={d.to} /><Inp name="accountFrom" label="First account" value={def.accountFrom} /><Inp name="accountTo" label="Last account" value={def.accountTo} /><Sel name="departmentId" label="Department" options={opts(lk.departments)} value={def.departmentId} blank="All" /><Sel name="locationId" label="Location" options={opts(lk.locations)} value={def.locationId} blank="All" /><Sel name="projectId" label="Project" options={opts(lk.projects)} value={def.projectId} blank="All" /></Grid>
      <fieldset className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[13px]"><legend className="label">Kinds of account (none ticked means all)</legend>{CLASSES.map((c) => <label key={c} className="flex items-center gap-1.5"><input type="checkbox" name="classes" value={c} defaultChecked={def.classes.includes(c)} /> {c.replace(/_/g, " ")}</label>)}</fieldset><div className="mt-4 flex justify-end"><button className="btn btn-primary">Run report</button></div></form></Card>
    {problem && <div className="mt-4"><Notice tone="bad">{problem}</Notice></div>}
    {r && <Card className="mt-4" title={open?.name ?? `${r.rowLabel}: ${r.measure.toLowerCase()}`}><Tbl head={[r.rowLabel, ...r.cols.map((c) => `#${c}`), ...(r.cols.length > 1 ? ["#Total"] : [])]} empty="Nothing matches." rows={r.rows.map((x) => [x.name, ...x.values.map(show), ...(r.cols.length > 1 ? [show(x.total)] : [])])} foot={["Total", ...r.totals.map(show), ...(r.cols.length > 1 ? [show(r.total)] : [])]} /></Card>}
    {r && ctx.role !== "viewer" && <FormCard title="Save this report" action={saveReportAction.bind(null, def as unknown as Record<string, unknown>)}><Inp name="name" label="Name" required value={open?.name} className="md:col-span-2" /></FormCard>}
  </>);
}
