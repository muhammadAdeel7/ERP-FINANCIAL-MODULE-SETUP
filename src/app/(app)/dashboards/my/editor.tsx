"use client";
/** The dashboard maker: the dashboard itself with live figures, and the settings of the item being changed beside it. */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { previewBoardAction, saveBoardAction } from "@/app/module-actions";
import { Icon, type IconName } from "@/components/icons";
import { Field, Notice } from "@/components/ui";
import { reach } from "@/lib/reach";
import { CHARTS, COMPARE, FIGURES, GROUPS, PERIODS, SIZES, SPLITS, figuresIn, fits, isTime, splitsFor, titleOf, type BoardDef, type Chart, type Filters, type Period, type Split, type Widget } from "@/lib/board-fields";
import type { WidgetResult } from "@/domain/dashboards";
import type { Segments } from "../filter-bar";
import { GRID, SPAN, WidgetCard } from "../widget";

type Start = { id: number | null; name: string; about: string; everyone: boolean; sharedWith: number[]; definition: BoardDef };
const ICON: Record<Chart, IconName> = { number: "tag", columns: "chart", line: "trend", bars: "list", table: "audit" };
const FIRST: Record<Chart, [string[], Split]> = { number: [["revenue"], "none"], columns: [["revenue", "expenses"], "month"], line: [["netProfit"], "month"], bars: [["sales"], "customer"], table: [["revenue", "expenses", "operatingProfit"], "department"] };
const newId = () => `n${Math.random().toString(36).slice(2, 10)}`;
const entries = <T extends object>(o: T) => Object.entries(o) as [keyof T & string, T[keyof T]][];

/** Keep an item valid after any change: figures that do not connect are dropped, and the split is one they all have. */
function settle(w: Widget): Widget {
  let figures: string[] = []; for (const f of w.figures) if (figures.length < CHARTS[w.chart].max && fits(w.chart, figures, f)) figures = [...figures, f];
  if (!figures.length) figures = FIRST[w.chart][0]; const can = splitsFor(w.chart, figures);
  return { ...w, figures, by: can.includes(w.by) ? w.by : can.includes(FIRST[w.chart][1]) ? FIRST[w.chart][1] : can[0], compare: w.chart === "number" ? w.compare : "none" };
}

export function Editor({ start, segments, people }: { start: Start; segments: Segments; people: { id: number; name: string }[] }) {
  const router = useRouter(), [saving, save] = useTransition();
  const [name, setName] = useState(start.name), [about, setAbout] = useState(start.about), [who, setWho] = useState(start.everyone ? "everyone" : start.sharedWith.length ? "people" : "me"), [chosen, setChosen] = useState(start.sharedWith);
  const [period, setPeriod] = useState<Period>(start.definition.period), [filters, setFilters] = useState<Filters>(start.definition.filters), [widgets, setWidgets] = useState(start.definition.widgets);
  const [openId, setOpenId] = useState<string | null>(null), [error, setError] = useState(""), [dirty, setDirty] = useState(false);
  const [results, setResults] = useState<Record<string, WidgetResult | string>>({}), asked = useRef(new Set<string>());
  const keyOf = (w: Widget) => JSON.stringify([w.chart, w.figures, w.by, w.period === "board" ? period : w.period, w.compare, w.top, filters]);

  // Work out only the items whose settings changed, shortly after the last change.
  useEffect(() => {
    const t = setTimeout(async () => {
      const todo = widgets.map((w) => ({ w, key: keyOf(w) })).filter((x) => !asked.current.has(x.key)); if (!todo.length) return;
      todo.forEach((x) => asked.current.add(x.key));
      const r = await reach(previewBoardAction({ period, filters, widgets: todo.map((x) => x.w) }));
      setResults((old) => ({ ...old, ...Object.fromEntries(todo.map((x) => [x.key, r.ok ? r.data[x.w.id] : r.error])) }));
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [widgets, period, filters]);
  useEffect(() => { if (!dirty) return; const warn = (e: BeforeUnloadEvent) => e.preventDefault(); window.addEventListener("beforeunload", warn); return () => window.removeEventListener("beforeunload", warn); }, [dirty]);

  const touch = <T,>(set: (v: T) => void) => (v: T) => { set(v); setDirty(true); };
  const list = touch(setWidgets), open = widgets.find((w) => w.id === openId);
  const change = (id: string, v: Partial<Widget>) => list(widgets.map((w) => (w.id === id ? settle({ ...w, ...v }) : w)));
  const add = (chart: Chart) => { const [figures, by] = FIRST[chart], w: Widget = { id: newId(), chart, figures, by, period: "board", compare: "none", size: chart === "number" ? "small" : chart === "table" ? "full" : "half", title: "", top: 8 }; list([...widgets, w]); setOpenId(w.id); requestAnimationFrame(() => document.getElementById(`item-${w.id}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" })); };
  const move = (i: number, by: number) => { const next = [...widgets], [w] = next.splice(i, 1); next.splice(i + by, 0, w); list(next); };
  const submit = () => save(async () => {
    if (who === "people" && !chosen.length) { setError("Tick the people who can see it, or choose Only me."); return; }
    setError(""); const r = await reach(saveBoardAction({ id: start.id, name, about, everyone: who === "everyone", sharedWith: who === "people" ? chosen : [], definition: { period, filters, widgets } }));
    if (!r.ok) { setError(r.error); return; } setDirty(false); router.push(`/dashboards/my/${r.data}`);
  });

  return (
    <div className="pb-24 lg:pb-0">
      <div className="sticky top-16 z-20 -mx-1 mb-3 flex flex-wrap items-center gap-2 bg-paper px-1 py-2">
        <h2 className="mr-auto text-[17px] font-semibold text-navy">{start.id ? "Change dashboard" : "New dashboard"}</h2>
        <Link href={start.id ? `/dashboards/my/${start.id}` : "/dashboards/my"} className="btn">Cancel</Link>
        <button type="button" className="btn btn-primary" onClick={submit} disabled={saving}>{saving ? "Saving…" : <>Save<span className="max-md:hidden"> dashboard</span></>}</button>
      </div>
      {error && <div className="mb-3" role="alert"><Notice tone="bad">{error}</Notice></div>}
      <div className="card mb-4 grid grid-cols-1 gap-3 !rounded-3xl p-4 md:grid-cols-4">
        <Field label="Name" className="md:col-span-2"><input className="input" value={name} maxLength={80} onChange={(e) => touch(setName)(e.target.value)} placeholder="Such as Monthly board pack" /></Field>
        <Field label="Description" className="md:col-span-2"><input className="input" value={about} maxLength={300} onChange={(e) => touch(setAbout)(e.target.value)} placeholder="Optional" /></Field>
        <Pick label="Dates" value={period} onChange={(v) => touch(setPeriod)(v as Period)} options={entries(PERIODS)} />
        {([["departmentId", "Department"], ["locationId", "Location"], ["projectId", "Project"]] as const).filter(([k]) => segments[k].length).map(([k, l]) => <Pick key={k} label={l} value={String(filters[k] ?? "")} onChange={(v) => touch(setFilters)({ ...filters, [k]: Number(v) || null })} options={[["", "All"], ...segments[k].map((s): [string, string] => [String(s.id), s.name])]} />)}
        <Pick label="Who can see and change it" value={who} onChange={touch(setWho)} options={[["me", "Only me"], ["everyone", "Administrators and accountants"], ["people", "People I choose"]]} />
        {who === "people" && <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px] md:col-span-4"><legend className="label">People</legend>{people.length === 0 && <span className="text-muted">There is no other administrator or accountant.</span>}
          {people.map((p) => <label key={p.id} className="flex items-center gap-1.5"><input type="checkbox" checked={chosen.includes(p.id)} onChange={(e) => touch(setChosen)(e.target.checked ? [...chosen, p.id] : chosen.filter((x) => x !== p.id))} />{p.name}</label>)}</fieldset>}
      </div>
      <div className="mb-4 flex flex-wrap items-center gap-2"><span className="text-[13px] font-medium text-muted">Add</span>
        {entries(CHARTS).map(([k, c]) => <button key={k} type="button" title={c.hint} onClick={() => add(k)} className="btn"><Icon name={ICON[k]} size={15} />{c.label}</button>)}</div>
      <div className={open ? "lg:grid lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start lg:gap-4" : ""}>
        {widgets.length === 0 ? <div className="card !rounded-3xl px-4 py-12 text-center text-[13px] text-muted">Choose what to add above. Each number or chart can be moved, resized and changed.</div>
          : <div className={GRID}>{widgets.map((w, i) => {
            const r = results[keyOf(w)], on = w.id === openId;
            return <div key={w.id} id={`item-${w.id}`} className={`flex min-w-0 scroll-mt-32 flex-col gap-1.5 rounded-3xl p-1.5 transition-colors duration-200 ${on ? "bg-brand-soft" : "bg-faint"} ${SPAN[w.size]}`}>
              <div className="flex items-center gap-0.5">
                <Tool icon="chevron" turn="rotate-90" label="Move earlier" off={i === 0} onClick={() => move(i, -1)} /><Tool icon="chevron" turn="-rotate-90" label="Move later" off={i === widgets.length - 1} onClick={() => move(i, 1)} />
                <button type="button" aria-expanded={on} onClick={() => setOpenId(on ? null : w.id)} className="ml-auto rounded-full px-2.5 py-1 text-[12px] font-medium text-navy hover:bg-hover">{on ? "Done" : "Change"}</button>
                <Tool icon="close" label="Remove" onClick={() => { list(widgets.filter((x) => x.id !== w.id)); if (on) setOpenId(null); }} />
              </div>
              <div className="min-w-0 flex-1">{r === undefined ? <div className="card grid h-full min-h-24 place-items-center text-[12.5px] text-muted">Working out…</div> : typeof r === "string" ? <div className="card p-4 text-[12.5px] text-bad">{r}</div> : <WidgetCard widget={w} result={{ ...r, title: titleOf(w) }} />}</div>
            </div>;
          })}</div>}
        {open && <Settings key={open.id} w={open} change={(v) => change(open.id, v)} close={() => setOpenId(null)} />}
      </div>
    </div>
  );
}

function Pick({ label, value, onChange, options, className }: { label: string; value: string; onChange: (v: string) => void; options: readonly (readonly [string, string])[]; className?: string }) {
  return <Field label={label} className={className}><select className="select" value={value} onChange={(e) => onChange(e.target.value)}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>;
}
function Tool({ icon, label, onClick, off, turn = "" }: { icon: IconName; label: string; onClick: () => void; off?: boolean; turn?: string }) {
  return <button type="button" aria-label={label} title={label} disabled={off} onClick={onClick} className="grid h-7 w-7 place-items-center rounded-full text-muted hover:bg-hover hover:text-navy disabled:opacity-30"><Icon name={icon} size={14} className={turn} /></button>;
}

/** Settings of one item. Only figures and splits that really connect are offered. */
function Settings({ w, change, close }: { w: Widget; change: (v: Partial<Widget>) => void; close: () => void }) {
  const max = CHARTS[w.chart].max, splits = splitsFor(w.chart, w.figures), last = FIGURES[w.figures[w.figures.length - 1]];
  const groups = (others: string[], keep?: string): ReactNode => GROUPS.map((g) => { const list = figuresIn(g).filter(([k]) => k === keep || (!w.figures.includes(k) && fits(w.chart, others, k))); return list.length > 0 && <optgroup key={g} label={g}>{list.map(([k, f]) => <option key={k} value={k}>{f.label}</option>)}</optgroup>; });
  return (
    <aside className="card fixed inset-x-2 bottom-2 z-50 max-h-[62vh] space-y-3 overflow-y-auto !rounded-3xl p-4 shadow-2xl lg:sticky lg:inset-auto lg:top-[124px] lg:z-10 lg:max-h-[calc(100vh-136px)] lg:shadow-none" aria-label="Settings of this item">
      <div className="flex items-center justify-between"><h3 className="text-[14px] font-semibold text-navy">What this shows</h3><Tool icon="close" label="Close settings" onClick={close} /></div>
      <div className="flex flex-wrap gap-1" role="group" aria-label="Show as">{entries(CHARTS).map(([k, c]) => <button key={k} type="button" aria-pressed={k === w.chart} title={c.hint} onClick={() => change({ chart: k, size: k === "number" ? "small" : w.size === "small" ? "half" : w.size })} className={`rounded-full px-2.5 py-1 text-[12.5px] transition-colors duration-200 ${k === w.chart ? "bg-[#24477a] font-medium text-white" : "bg-faint text-soft-ink hover:bg-hover"}`}>{c.label}</button>)}</div>
      <div className="space-y-2"><span className="label">{max > 1 ? `Figures (up to ${max})` : "Figure"}</span>
        {w.figures.map((f, i) => <div key={f} className="flex items-center gap-1"><select aria-label={`Figure ${i + 1}`} className="select min-w-0" value={f} onChange={(e) => change({ figures: w.figures.map((x) => (x === f ? e.target.value : x)) })}>{groups(w.figures.filter((x) => x !== f), f)}</select>{w.figures.length > 1 && <Tool icon="close" label={`Remove ${FIGURES[f].label}`} onClick={() => change({ figures: w.figures.filter((x) => x !== f) })} />}</div>)}
        {w.figures.length < max && <select aria-label="Add a figure" className="select" value="" onChange={(e) => e.target.value && change({ figures: [...w.figures, e.target.value] })}><option value="">Add a figure that connects…</option>{groups(w.figures)}</select>}
        <p className="text-[12px] text-muted">{last.help}.{last.from && ` Worked out from ${last.from.map((x) => FIGURES[x].label.toLowerCase()).join(" and ")}.`}</p></div>
      {w.chart !== "number" && <Pick label="Split by" value={w.by} onChange={(v) => change({ by: v as Split })} options={splits.map((s) => [s, SPLITS[s]])} />}
      <Pick label="Dates" value={w.period} onChange={(v) => change({ period: v as Widget["period"] })} options={[["board", "Same as the dashboard"], ...entries(PERIODS)]} />
      {w.chart === "number" && <Pick label="Compare with" value={w.compare} onChange={(v) => change({ compare: v as Widget["compare"] })} options={entries(COMPARE)} />}
      {(w.chart === "bars" || w.chart === "table") && !isTime(w.by) && w.by !== "age" && <Pick label="How many to show" value={String(w.top)} onChange={(v) => change({ top: Number(v) })} options={[...new Set([5, 8, 10, 15, 25, w.top])].sort((a, b) => a - b).map((n) => [String(n), `The largest ${n}`])} />}
      <Pick label="Width" value={w.size} onChange={(v) => change({ size: v as Widget["size"] })} options={entries(SIZES)} />
      <Field label="Title"><input className="input" value={w.title} maxLength={80} placeholder="Named after the figures" onChange={(e) => change({ title: e.target.value })} /></Field>
    </aside>
  );
}
