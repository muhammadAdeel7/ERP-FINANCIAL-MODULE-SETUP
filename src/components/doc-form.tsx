"use client";
/** Shared line-item editor with live tax preview, used by sales invoices and vendor bills. */
import { useEffect, useRef, useState } from "react";
import type { Lookups } from "@/lib/lookups";
import { formatMoney } from "@/domain/money";

export type DocLine = { itemId: string; description: string; kind: "goods" | "service"; quantity: string; unitPrice: string; accountId: string };
export const blankLine = (): DocLine => ({ itemId: "", description: "", kind: "goods", quantity: "1", unitPrice: "", accountId: "" });

export function LineEditor({ lines, setLines, lookups, showAccount }: {
  lines: DocLine[]; setLines: (f: (l: DocLine[]) => DocLine[]) => void; lookups: Lookups; showAccount?: "expense";
}) {
  const set = (i: number, patch: Partial<DocLine>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const accounts = lookups.accounts.filter((a) => !a.isControl && ["asset", "cost_of_sales", "operating_expense", "other"].includes(a.class));
  return (
    <table className="table">
      <thead><tr><th className="w-[22%]">Item</th><th>Description</th><th className="w-[100px]">Type</th>{showAccount && <th className="w-[22%]">Expense / asset account</th>}<th className="num w-[90px]">Qty</th><th className="num w-[130px]">Unit price</th><th className="num w-[120px]">Amount</th><th /></tr></thead>
      <tbody>{lines.map((l, i) => {
        const amt = Number(l.quantity || 0) * Number(l.unitPrice || 0);
        return (
          <tr key={i}>
            <td><select className="select" value={l.itemId} onChange={(e) => {
              const it = lookups.items.find((x) => String(x.id) === e.target.value);
              set(i, { itemId: e.target.value, ...(it ? { kind: it.kind, description: it.name, unitPrice: l.unitPrice || (it.price ?? "") } : {}) });
            }}><option value="">— free text —</option>{lookups.items.map((it) => <option key={it.id} value={it.id}>{it.code} · {it.name}</option>)}</select></td>
            <td><input className="input" value={l.description} onChange={(e) => set(i, { description: e.target.value })} /></td>
            <td><select className="select min-w-[96px]" value={l.kind} disabled={!!l.itemId} onChange={(e) => set(i, { kind: e.target.value as DocLine["kind"] })}><option value="goods">Goods</option><option value="service">Service</option></select></td>
            {showAccount && <td><select className="select" value={l.accountId} onChange={(e) => set(i, { accountId: e.target.value })}><option value="">{l.itemId ? "Item default" : "Select…"}</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}</select></td>}
            <td><input className="input num" inputMode="decimal" value={l.quantity} onChange={(e) => set(i, { quantity: e.target.value })} /></td>
            <td><input className="input num" inputMode="decimal" value={l.unitPrice} onChange={(e) => set(i, { unitPrice: e.target.value })} /></td>
            <td className="num pt-3">{formatMoney(amt)}</td>
            <td>{lines.length > 1 && <button className="text-muted hover:text-bad" aria-label="Remove line" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}>✕</button>}</td>
          </tr>);
      })}</tbody>
    </table>
  );
}

type TaxPreview = { line: number; code: string; version: number; jurisdiction: string; base: string; rate: string; amount: string; reasons: string[]; creditable?: boolean; reverseCharge?: boolean };
export type Preview = { subtotal: string; total: string; taxes: TaxPreview[]; notes: string[]; warnings?: string[]; taxTotal?: string; vendorTax?: string; reverseChargeTax?: string };

/** Re-run the server-side tax engine whenever the inputs change (debounced). */
export function usePreview<T>(input: T | null, fn: (i: T) => Promise<{ ok: true; data: Preview } | { ok: false; error: string }>) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  const key = JSON.stringify(input);
  useEffect(() => {
    if (!input) { setPreview(null); setError(null); return; }
    const n = ++seq.current;
    const t = setTimeout(async () => {
      const r = await fn(input);
      if (n !== seq.current) return;
      if (r.ok) { setPreview(r.data); setError(null); } else { setPreview(null); setError(r.error); }
    }, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return { preview, error };
}

export function TaxPreviewPanel({ preview, error, kind }: { preview: Preview | null; error: string | null; kind: "sale" | "purchase" }) {
  if (error) return <div className="px-4 py-3 text-[13px] text-bad">{error}</div>;
  if (!preview) return <div className="px-4 py-3 text-[13px] text-muted">Choose a {kind === "sale" ? "customer" : "vendor"} and add lines to see the tax calculation.</div>;
  return (
    <div>
      {preview.taxes.length > 0 && (
        <table className="table">
          <thead><tr><th>Line</th><th>Tax code</th><th>Authority</th><th className="num">Base</th><th className="num">Rate</th><th className="num">Tax</th>{kind === "purchase" && <th>Input</th>}<th>Why</th></tr></thead>
          <tbody>{preview.taxes.map((t, i) => (
            <tr key={i}>
              <td>{t.line}</td><td className="code">{t.code} v{t.version}</td><td>{t.jurisdiction}</td>
              <td className="num">{formatMoney(t.base)}</td><td className="num">{Number(t.rate)}%</td><td className="num">{formatMoney(t.amount)}</td>
              {kind === "purchase" && <td className="text-[12px]">{t.reverseCharge ? "Reverse charge" : t.creditable ? "Creditable" : <span className="text-warn">Not creditable</span>}</td>}
              <td className="text-[12px] text-muted">{t.reasons.join(" · ")}</td>
            </tr>))}</tbody>
        </table>)}
      {(preview.notes.length > 0 || (preview.warnings?.length ?? 0) > 0) && (
        <ul className="space-y-1 px-4 py-2 text-[12.5px]">
          {preview.warnings?.map((w, i) => <li key={`w${i}`} className="text-warn">⚠ {w}</li>)}
          {preview.notes.map((n, i) => <li key={i} className="text-muted">{n}</li>)}
        </ul>)}
      <div className="flex justify-end gap-8 border-t border-line px-4 py-3 text-[13px]">
        <span>Subtotal <b className="num">{formatMoney(preview.subtotal)}</b></span>
        {kind === "sale" ? <span>Tax <b className="num">{formatMoney(preview.taxTotal)}</b></span> : <span>Tax charged by vendor <b className="num">{formatMoney(preview.vendorTax)}</b>{Number(preview.reverseChargeTax) > 0 && <> · reverse charge <b className="num">{formatMoney(preview.reverseChargeTax)}</b></>}</span>}
        <span>Total {kind === "purchase" && "payable"} <b className="num text-[15px]">{formatMoney(preview.total)}</b></span>
      </div>
    </div>
  );
}
