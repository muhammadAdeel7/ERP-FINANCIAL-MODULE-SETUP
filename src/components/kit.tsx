/** Short forms of the pieces most screens are made of. */
import type { ReactNode } from "react";
import type { ActionResult } from "@/app/actions";
import { SubmitForm } from "./client";
import { Card, EmptyRow, Field } from "./ui";

export type Opt = { value: string | number; label: string };
export const opts = (list: { id: number; code?: string; name: string }[]): Opt[] => list.map((x) => ({ value: x.id, label: x.code ? `${x.code} · ${x.name}` : x.name }));
export const words = (list: readonly string[]): Opt[] => list.map((x) => ({ value: x, label: x.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()) }));

export function Sel({ name, label, options, value, required, blank = "—", className }: { name: string; label: string; options: Opt[]; value?: string | number | null; required?: boolean; blank?: string | null; className?: string }) {
  return <Field label={label} className={className}><select name={name} required={required} defaultValue={value ?? ""} className="select">{blank !== null && <option value="">{required && blank === "—" ? "Choose…" : blank}</option>}{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></Field>;
}
export function Inp({ name, label, value, required, type = "text", className, hint }: { name: string; label: string; value?: string | number | null; required?: boolean; type?: "text" | "date" | "amount"; className?: string; hint?: string }) {
  return <Field label={label} className={className}><input name={name} required={required} defaultValue={value ?? ""} type={type === "date" ? "date" : "text"} inputMode={type === "amount" ? "decimal" : undefined} placeholder={hint} className={`input ${type === "amount" ? "num" : ""}`} /></Field>;
}
export function Area({ name, label, value, required, rows = 3, className = "md:col-span-4", hint }: { name: string; label: string; value?: string | null; required?: boolean; rows?: number; className?: string; hint?: string }) {
  return <Field label={label} className={className}><textarea name={name} required={required} rows={rows} defaultValue={value ?? ""} placeholder={hint} className="input h-auto w-full" /></Field>;
}
export const Grid = ({ children }: { children: ReactNode }) => <div className="grid grid-cols-1 gap-3 md:grid-cols-4">{children}</div>;

/** A card holding one form, four fields to a row. */
export function FormCard({ title, action, submit = "Save", redirectTo, reset, children, note, actions, className = "mt-4", id }: { title: string; action: (v: Record<string, string>) => Promise<ActionResult<unknown>>; submit?: string; redirectTo?: string; reset?: boolean; children: ReactNode; note?: ReactNode; actions?: ReactNode; className?: string; id?: string }) {
  return <Card title={title} className={className} actions={actions}><SubmitForm key={id} action={action} submitLabel={submit} redirectTo={redirectTo} resetOnSuccess={reset} className="p-4"><Grid>{children}</Grid>{note && <p className="mt-2 text-[12px] text-muted">{note}</p>}</SubmitForm></Card>;
}

/** Head labels starting with "#" are number columns. */
export function Tbl({ head, rows, empty, foot }: { head: string[]; rows: ReactNode[][]; empty: string; foot?: ReactNode[] }) {
  const cls = (i: number) => (head[i]?.startsWith("#") ? "num" : undefined);
  return <div className="overflow-x-auto"><table className="table"><thead><tr>{head.map((h, i) => <th key={i} className={cls(i)}>{h.replace(/^#/, "")}</th>)}</tr></thead>
    <tbody>{rows.length === 0 ? <EmptyRow cols={head.length}>{empty}</EmptyRow> : rows.map((r, n) => <tr key={n}>{r.map((c, i) => <td key={i} className={cls(i)}>{c}</td>)}</tr>)}</tbody>
    {foot && rows.length > 0 && <tfoot><tr className="font-semibold">{foot.map((c, i) => <td key={i} className={cls(i)}>{c}</td>)}</tr></tfoot>}</table></div>;
}
export const Stats = ({ children }: { children: ReactNode }) => <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">{children}</div>;
