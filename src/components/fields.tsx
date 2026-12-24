"use client";
/** Form pieces shared by the newer screens: account search inside a plain form, repeating lines, a form that shows its calculation, and files. */
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition, type ReactNode } from "react";
import type { ActionResult } from "@/app/actions";
import { formatMoney } from "@/domain/money";
import { AccountPicker, type PickAccount } from "./account-picker";
import { reach } from "@/lib/reach";

export function AccountField({ name, accounts, defaultValue = "" }: { name: string; accounts: PickAccount[]; defaultValue?: string | number }) {
  const [v, setV] = useState(String(defaultValue));
  return <><AccountPicker accounts={accounts} value={v} onChange={setV} /><input type="hidden" name={name} value={v} /></>;
}

export type Column = { key: string; label: string; type?: "text" | "date" | "amount" | "select" | "account"; options?: { value: string; label: string }[]; width?: string; placeholder?: string };
type Row = Record<string, string>;
const values = (form: HTMLFormElement) => Object.fromEntries([...new FormData(form).entries()].filter(([, v]) => typeof v === "string").map(([k, v]) => [k, String(v)]));

/** A header (children) plus as many lines as needed. The total is quantity × price when both columns exist, else the amount column. */
export function LinesForm({ columns, accounts = [], initial, blank, action, children, submitLabel = "Save", redirectTo, minLines = 1, total = true }: {
  columns: Column[]; accounts?: PickAccount[]; initial?: Row[]; blank: Row; minLines?: number; total?: boolean;
  action: (header: Row, lines: Row[]) => Promise<ActionResult<unknown>>; children: ReactNode; submitLabel?: string; redirectTo: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const next = useRef(initial?.length ?? minLines);
  const [lines, setLines] = useState<{ id: number; v: Row }[]>(() => (initial ?? Array.from({ length: minLines }, () => blank)).map((v, id) => ({ id, v: { ...v } })));
  const set = (id: number, k: string, val: string) => setLines((ls) => ls.map((l) => (l.id === id ? { ...l, v: { ...l.v, [k]: val } } : l)));
  const value = (v: Row) => ("unitPrice" in blank ? (Number(v.quantity) || 0) * (Number(v.unitPrice) || 0) : Number(v.amount) || 0);
  return (
    <form onSubmit={(e) => {
      e.preventDefault(); const h = values(e.currentTarget); setError(null);
      start(async () => { const r = await reach(action(h, lines.map((l) => l.v))); if (!r.ok) setError(r.error); else router.push(redirectTo.replace("{id}", String(r.data))); });
    }}>
      {children}
      <div className="overflow-x-auto border-t border-line"><table className="table">
        <thead><tr><th>#</th>{columns.map((c) => <th key={c.key} className={c.type === "amount" ? "num" : ""} style={{ minWidth: c.width }}>{c.label}</th>)}{"unitPrice" in blank && <th className="num">Amount</th>}<th /></tr></thead>
        <tbody>{lines.map((l, i) => <tr key={l.id}><td className="text-muted">{i + 1}</td>
          {columns.map((c) => <td key={c.key}>{
            c.type === "account" ? <AccountPicker accounts={accounts} value={l.v[c.key] ?? ""} onChange={(x) => set(l.id, c.key, x)} />
            : c.type === "select" ? <select aria-label={c.label} className="select" value={l.v[c.key] ?? ""} onChange={(e) => set(l.id, c.key, e.target.value)}><option value="">Choose…</option>{c.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
            : <input aria-label={c.label} className={`input ${c.type === "amount" ? "num" : ""}`} type={c.type === "date" ? "date" : "text"} inputMode={c.type === "amount" ? "decimal" : undefined} placeholder={c.placeholder} value={l.v[c.key] ?? ""} onChange={(e) => set(l.id, c.key, e.target.value)} />}</td>)}
          {"unitPrice" in blank && <td className="num">{formatMoney(value(l.v))}</td>}
          <td>{lines.length > 1 && <button type="button" className="link text-[12.5px]" onClick={() => setLines((ls) => ls.filter((x) => x.id !== l.id))}>Remove</button>}</td></tr>)}
        </tbody></table></div>
      <div className="flex flex-wrap items-center gap-3 border-t border-line p-4">
        <button type="button" className="btn" onClick={() => { const id = next.current++; setLines((ls) => [...ls, { id, v: { ...blank } }]); }}>Add line</button>
        {total && <span className="text-[13px] text-muted">Total <b className="num text-ink">{formatMoney(lines.reduce((a, l) => a + value(l.v), 0))}</b></span>}
        {error && <span role="alert" className="text-[13px] text-bad">{error}</span>}
        <button className="btn btn-primary ml-auto" disabled={pending}>{pending ? "Working…" : submitLabel}</button>
      </div>
    </form>);
}

type Preview = { amount: string; endDate: string; rows: { dueDate: string; payment: string; principal: string; interest: string; depreciation: string; balance: string }[] };
/** Schedule form: "Calculate" shows every line before anything is saved or posted. */
export function ScheduleForm({ action, preview, children, amountLabel }: {
  action: (v: Row) => Promise<ActionResult<unknown>>; preview: (v: Row) => Promise<ActionResult<Preview>>; children: ReactNode; amountLabel: string;
}) {
  const router = useRouter(), ref = useRef<HTMLFormElement>(null);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [p, setP] = useState<Preview | null>(null);
  const cols = (["payment", "principal", "interest", "depreciation"] as const).filter((k) => p?.rows.some((r) => Number(r[k]) !== 0));
  return (
    <form ref={ref} onChange={() => setP(null)} onSubmit={(e) => { e.preventDefault(); const v = values(e.currentTarget); setError(null);
      start(async () => { const r = await reach(action(v)); if (!r.ok) setError(r.error); else router.push(`/gl/schedules/${r.data}`); }); }}>
      <div className="p-4">{children}
        <div className="mt-4 flex items-center justify-end gap-3">{error && <span role="alert" className="mr-auto text-[13px] text-bad">{error}</span>}
          <button type="button" className="btn" disabled={pending} onClick={() => { const v = values(ref.current!); setError(null); start(async () => { const r = await reach(preview(v)); if (!r.ok) { setP(null); setError(r.error); } else setP(r.data); }); }}>Calculate</button>
          <button className="btn btn-primary" disabled={pending}>{pending ? "Working…" : "Save and post opening entry"}</button></div></div>
      {p && <div className="border-t border-line"><p className="px-4 py-3 text-[13px]">{amountLabel} <b>Rs {formatMoney(p.amount)}</b>, ending {p.endDate}. Nothing is saved yet.</p>
        <div className="max-h-96 overflow-auto"><table className="table"><thead><tr><th>Date</th>{cols.map((c) => <th key={c} className="num">{c[0].toUpperCase() + c.slice(1)}</th>)}<th className="num">Balance</th></tr></thead>
          <tbody>{p.rows.map((r, i) => <tr key={i}><td>{r.dueDate}</td>{cols.map((c) => <td key={c} className="num">{formatMoney(r[c], { blankZero: true })}</td>)}<td className="num">{formatMoney(r.balance)}</td></tr>)}</tbody></table></div></div>}
    </form>);
}

export function FileButton({ upload, accept }: { upload: (f: FormData) => Promise<ActionResult<unknown>>; accept: string }) {
  const router = useRouter(), [pending, start] = useTransition(), [error, setError] = useState<string | null>(null);
  return <span className="inline-flex items-center gap-2">{error && <span role="alert" className="text-[12px] text-bad">{error}</span>}
    <label className="btn cursor-pointer">{pending ? "Uploading…" : "Add file"}<input type="file" accept={accept} className="sr-only" disabled={pending} onChange={(e) => {
      const el = e.currentTarget, f = el.files?.[0]; if (!f) return; setError(null);
      if (f.size > 5 * 1024 * 1024) { setError("Files can be up to 5 MB."); el.value = ""; return; }
      const d = new FormData(); d.set("file", f); el.value = ""; start(async () => { const r = await reach(upload(d)); if (!r.ok) setError(r.error); else router.refresh(); });
    }} /></label></span>;
}

/** Text box that can be filled from a CSV file, for imports. */
export function ImportForm({ action, placeholder, submitLabel, redirectTo, noun }: { action: (text: string) => Promise<ActionResult<unknown>>; placeholder: string; submitLabel: string; redirectTo?: string; noun: string }) {
  const router = useRouter(), [text, setText] = useState(""), [pending, start] = useTransition(), [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  return <div className="p-4"><input type="file" accept=".csv,.txt" aria-label="Choose a CSV file" className="mb-2 text-[13px]" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setText(await f.text()); }} />
    <textarea aria-label="Rows to import" className="input code h-48 w-full" value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder} />
    <div className="mt-3 flex items-center justify-end gap-3">{msg && <span role="alert" className={`mr-auto text-[13px] ${msg.ok ? "text-good" : "text-bad"}`}>{msg.t}</span>}
      <button type="button" className="btn btn-primary" disabled={pending || !text.trim()} onClick={() => { setMsg(null); start(async () => { const r = await reach(action(text)); if (!r.ok) setMsg({ ok: false, t: r.error }); else { setMsg({ ok: true, t: `Imported ${Array.isArray(r.data) ? r.data.length : r.data} ${noun}.` }); setText(""); if (redirectTo) router.push(redirectTo); else router.refresh(); } }); }}>{pending ? "Working…" : submitLabel}</button></div></div>;
}
