"use client";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import Decimal from "decimal.js";
import type { Lookups } from "@/lib/lookups";
import { createJournalAction, createRecurringAction } from "@/app/actions";
import { Card, Field, Notice } from "@/components/ui";
import { AccountPicker } from "@/components/account-picker";
import { formatMoney } from "@/domain/money";
import { reach } from "@/lib/reach";

type Line = { accountId: string; debit: string; credit: string; description: string; locationId: string; departmentId: string; projectId: string };
const blank = (): Line => ({ accountId: "", debit: "", credit: "", description: "", locationId: "", departmentId: "", projectId: "" });
const dec = (v: string) => { try { return new Decimal(v || 0); } catch { return new Decimal(0); } };

export function JournalForm({ lookups, defaultDate, recurring = false }: { lookups: Lookups; defaultDate: string; recurring?: boolean }) {
  const router = useRouter();
  const [date, setDate] = useState(defaultDate);
  const [description, setDescription] = useState("");
  const [autoReverseOn, setAutoReverseOn] = useState("");
  const [name, setName] = useState("");
  const [frequency, setFrequency] = useState<"monthly" | "quarterly" | "yearly">("monthly");
  const [endOn, setEndOn] = useState("");
  const [lines, setLines] = useState<Line[]>([blank(), blank()]);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const set = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const dr = useMemo(() => lines.reduce((a, l) => a.plus(dec(l.debit)), new Decimal(0)), [lines]);
  const cr = useMemo(() => lines.reduce((a, l) => a.plus(dec(l.credit)), new Decimal(0)), [lines]);
  const diff = dr.minus(cr);
  const postable = lookups.accounts.filter((a) => !a.isControl);

  return (
    <div className="space-y-4">
      <Card>
        {recurring ? (
        <div className="grid grid-cols-1 gap-3 p-4 md:grid-cols-4">
          <Field label="Name"><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Office rent" /></Field>
          <Field label="Journal description" className="md:col-span-3"><input className="input" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. Monthly office rent, Karachi head office" /></Field>
          <Field label="Repeats"><select className="select" value={frequency} onChange={(e) => setFrequency(e.target.value as typeof frequency)}>
            <option value="monthly">Every month</option><option value="quarterly">Every quarter</option><option value="yearly">Every year</option></select></Field>
          <Field label="First journal on"><input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Last journal on (optional)"><input type="date" className="input" value={endOn} onChange={(e) => setEndOn(e.target.value)} /></Field>
        </div>) : (
        <div className="grid grid-cols-1 gap-3 p-4 md:grid-cols-4">
          <Field label="Journal date"><input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Description" className="md:col-span-2"><input className="input" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. December electricity accrual" /></Field>
          <Field label="Auto-reverse on (accruals, optional)"><input type="date" className="input" value={autoReverseOn} onChange={(e) => setAutoReverseOn(e.target.value)} /></Field>
        </div>)}
      </Card>
      <Card title="Lines" actions={<button className="btn !py-1" onClick={() => setLines((l) => [...l, blank()])}>Add line</button>}>
        <div className="overflow-x-auto"><table className="table">
          <thead><tr><th>Account</th><th>Location</th><th>Department</th><th>Project</th><th>Line description</th><th className="num w-[110px]">Debit</th><th className="num w-[110px]">Credit</th><th></th></tr></thead>
          <tbody>{lines.map((l, i) => (
            <tr key={i}>
              <td className="min-w-[200px]"><AccountPicker accounts={postable} value={l.accountId} onChange={(id) => set(i, { accountId: id })} /></td>
              <td><select className="select" value={l.locationId} onChange={(e) => set(i, { locationId: e.target.value })}><option value="">—</option>{lookups.locations.map((x) => <option key={x.id} value={x.id}>{x.code}</option>)}</select></td>
              <td><select className="select" value={l.departmentId} onChange={(e) => set(i, { departmentId: e.target.value })}><option value="">—</option>{lookups.departments.map((x) => <option key={x.id} value={x.id}>{x.code}</option>)}</select></td>
              <td><select className="select" value={l.projectId} onChange={(e) => set(i, { projectId: e.target.value })}><option value="">—</option>{lookups.projects.map((x) => <option key={x.id} value={x.id}>{x.code}</option>)}</select></td>
              <td><input className="input min-w-[100px]" value={l.description} onChange={(e) => set(i, { description: e.target.value })} /></td>
              <td><input className="input num min-w-[96px]" inputMode="decimal" value={l.debit} onChange={(e) => set(i, { debit: e.target.value, credit: e.target.value ? "" : l.credit })} /></td>
              <td><input className="input num min-w-[96px]" inputMode="decimal" value={l.credit} onChange={(e) => set(i, { credit: e.target.value, debit: e.target.value ? "" : l.debit })} /></td>
              <td>{lines.length > 2 && <button className="text-muted hover:text-bad" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))} aria-label="Remove line">✕</button>}</td>
            </tr>))}
          </tbody>
          <tfoot><tr><td colSpan={5}>{diff.isZero() ? "Balanced" : <span className="text-bad">Out of balance by {formatMoney(diff.abs())}</span>}</td>
            <td className="num">{formatMoney(dr)}</td><td className="num">{formatMoney(cr)}</td><td /></tr></tfoot>
        </table></div>
      </Card>
      <p className="text-[12.5px] text-muted">Control accounts (trade receivables 1100, trade payables 2010, GRNI 2040) are hidden: they only accept postings from their subledgers.</p>
      {error && <Notice tone="bad">{error}</Notice>}
      <div className="flex justify-end gap-2">
        <button className="btn" onClick={() => router.back()}>Cancel</button>
        <button className="btn btn-primary" disabled={pending || !diff.isZero() || dr.isZero()} onClick={() => start(async () => {
          setError(null);
          const payload = lines.filter((l) => l.accountId).map((l) => ({ accountId: Number(l.accountId), debit: l.debit || 0, credit: l.credit || 0, description: l.description || null, locationId: l.locationId ? Number(l.locationId) : null, departmentId: l.departmentId ? Number(l.departmentId) : null, projectId: l.projectId ? Number(l.projectId) : null }));
          if (recurring) {
            const r = await reach(createRecurringAction({ name, description, frequency, startOn: date, endOn: endOn || null, lines: payload }));
            if (r.ok) router.push("/gl/recurring?saved=1"); else setError(r.error);
            return;
          }
          const r = await reach(createJournalAction({ journalDate: date, description, autoReverseOn: autoReverseOn || null, lines: payload }));
          if (r.ok) router.push(`/gl/journals/${r.data}`); else setError(r.error);
        })}>{pending ? "Saving…" : recurring ? "Save recurring journal" : "Save draft"}</button>
      </div>
    </div>
  );
}
