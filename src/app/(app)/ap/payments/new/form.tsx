"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import type { Lookups } from "@/lib/lookups";
import { createPaymentAction, previewPaymentAction } from "@/app/actions";
import { Card, Field, Notice, fmtDate } from "@/components/ui";
import { formatMoney } from "@/domain/money";
import { reach } from "@/lib/reach";

type Bill = { id: number; number: string; vendorId: number; date: string; due: string; supplierInvoiceNo: string; open: string };
type Prev = { gross: string; wht: string; net: string; notes: string[]; lines: { bill: string; category: string; section: string; base: string; rate: string; amount: string; reasons: string[] }[] };

export function PaymentForm({ lookups, openBills, defaultDate, defaultVendor }: { lookups: Lookups; openBills: Bill[]; defaultDate: string; defaultVendor: string }) {
  const router = useRouter();
  const [vendorId, setVendorId] = useState(defaultVendor);
  const [date, setDate] = useState(defaultDate);
  const [bankId, setBankId] = useState(lookups.banks[0] ? String(lookups.banks[0].id) : "");
  const [instr, setInstr] = useState("");
  const [alloc, setAlloc] = useState<Record<number, string>>({});
  const [prev, setPrev] = useState<Prev | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const bills = openBills.filter((b) => String(b.vendorId) === vendorId);
  const allocations = Object.entries(alloc).filter(([, v]) => Number(v) > 0).map(([k, v]) => ({ billId: Number(k), amount: v }));
  const input = vendorId && allocations.length ? { vendorId: Number(vendorId), paymentDate: date, bankAccountId: Number(bankId), instrumentNo: instr || null, allocations } : null;
  const key = JSON.stringify(input);
  useEffect(() => {
    if (!input) { setPrev(null); return; }
    const t = setTimeout(async () => { const r = await reach(previewPaymentAction(input)); if (r.ok) { setPrev(r.data); setError(null); } else { setPrev(null); setError(r.error); } }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return (
    <div className="space-y-4">
      <Card><div className="grid grid-cols-1 gap-3 p-4 md:grid-cols-4">
        <Field label="Vendor"><select className="select" value={vendorId} onChange={(e) => { setVendorId(e.target.value); setAlloc({}); }}><option value="">Select…</option>{lookups.vendors.map((v) => <option key={v.id} value={v.id}>{v.code} · {v.name}</option>)}</select></Field>
        <Field label="Payment date"><input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="Pay from"><select className="select" value={bankId} onChange={(e) => setBankId(e.target.value)}>{lookups.banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
        <Field label="Cheque / transfer reference"><input className="input" value={instr} onChange={(e) => setInstr(e.target.value)} /></Field>
      </div></Card>
      <Card title="Bills to pay">
        {!vendorId ? <div className="px-4 py-3 text-[13px] text-muted">Choose a vendor.</div> : bills.length === 0 ? <div className="px-4 py-3 text-[13px] text-muted">No open bills for this vendor.</div> : (
          <table className="table"><thead><tr><th>Bill</th><th>Supplier invoice</th><th>Date</th><th>Due</th><th className="num">Open</th><th className="num w-[170px]">Pay (gross)</th></tr></thead>
            <tbody>{bills.map((b) => <tr key={b.id}><td className="code">{b.number}</td><td className="code text-muted">{b.supplierInvoiceNo}</td><td>{fmtDate(b.date)}</td><td>{fmtDate(b.due)}</td><td className="num">{formatMoney(b.open)}</td>
              <td><div className="flex gap-1"><input className="input num" inputMode="decimal" value={alloc[b.id] ?? ""} onChange={(e) => setAlloc((a) => ({ ...a, [b.id]: e.target.value }))} /><button className="btn !px-2 !py-1" onClick={() => setAlloc((a) => ({ ...a, [b.id]: b.open }))}>Full</button></div></td></tr>)}</tbody></table>)}
      </Card>
      <Card title="Withholding (calculated by the tax engine)">
        {!prev ? <div className="px-4 py-3 text-[13px] text-muted">Enter amounts to see withholding.</div> : <>
          {prev.lines.length > 0 && <table className="table"><thead><tr><th>Bill</th><th>Section</th><th className="num">Base</th><th className="num">Rate</th><th className="num">Withheld</th><th>Why</th></tr></thead>
            <tbody>{prev.lines.map((l, i) => <tr key={i}><td className="code">{l.bill}</td><td>{l.section}</td><td className="num">{formatMoney(l.base)}</td><td className="num">{Number(l.rate)}%</td><td className="num">{formatMoney(l.amount)}</td><td className="text-[12px] text-muted">{l.reasons.join(" · ")}</td></tr>)}</tbody></table>}
          {prev.notes.map((n, i) => <div key={i} className="px-4 py-1 text-[12.5px] text-muted">{n}</div>)}
          <div className="flex justify-end gap-8 border-t border-line px-4 py-3 text-[13px]">
            <span>Payable settled <b className="num">{formatMoney(prev.gross)}</b></span><span>Tax withheld <b className="num">{formatMoney(prev.wht)}</b></span><span>Paid from bank <b className="num text-[15px]">{formatMoney(prev.net)}</b></span>
          </div></>}
      </Card>
      {error && <Notice tone="bad">{error}</Notice>}
      <div className="flex justify-end gap-2">
        <button className="btn" onClick={() => router.back()}>Cancel</button>
        <button className="btn btn-primary" disabled={!input || !prev || pending} onClick={() => start(async () => {
          const r = await reach(createPaymentAction(input!));
          if (r.ok) router.push(`/ap/payments/${r.data.id}`); else setError(r.error);
        })}>{pending ? "Saving…" : "Send for approval"}</button>
      </div>
    </div>
  );
}
