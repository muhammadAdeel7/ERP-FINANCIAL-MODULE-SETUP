"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import Decimal from "decimal.js";
import type { Lookups } from "@/lib/lookups";
import { createReceiptAction } from "@/app/actions";
import { Card, Field, Notice, fmtDate } from "@/components/ui";
import { formatMoney } from "@/domain/money";
import { reach } from "@/lib/reach";

const n = (v: string) => { try { return new Decimal(v || 0); } catch { return new Decimal(0); } };

export function ReceiptForm({ lookups, openInvoices, defaultDate }: { lookups: Lookups; openInvoices: { id: number; number: string; customerId: number; date: string; open: string }[]; defaultDate: string }) {
  const router = useRouter();
  const [customerId, setCustomerId] = useState("");
  const [date, setDate] = useState(defaultDate);
  const [bankId, setBankId] = useState(lookups.banks[0] ? String(lookups.banks[0].id) : "");
  const [cash, setCash] = useState(""); const [wht, setWht] = useState(""); const [stw, setStw] = useState("");
  const [cert, setCert] = useState(""); const [instr, setInstr] = useState("");
  const [alloc, setAlloc] = useState<Record<number, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const invs = openInvoices.filter((i) => String(i.customerId) === customerId);
  const gross = n(cash).plus(n(wht)).plus(n(stw));
  const allocated = Object.values(alloc).reduce((a, v) => a.plus(n(v)), new Decimal(0));
  return (
    <div className="space-y-4">
      <Card><div className="grid grid-cols-1 gap-3 p-4 md:grid-cols-4">
        <Field label="Customer"><select className="select" value={customerId} onChange={(e) => { setCustomerId(e.target.value); setAlloc({}); }}><option value="">Select…</option>{lookups.customers.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</select></Field>
        <Field label="Receipt date"><input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="Deposited into"><select className="select" value={bankId} onChange={(e) => setBankId(e.target.value)}>{lookups.banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
        <Field label="Cheque / transfer reference"><input className="input" value={instr} onChange={(e) => setInstr(e.target.value)} /></Field>
        <Field label="Cash received"><input className="input num" inputMode="decimal" value={cash} onChange={(e) => setCash(e.target.value)} /></Field>
        <Field label="Income tax withheld by customer"><input className="input num" inputMode="decimal" value={wht} onChange={(e) => setWht(e.target.value)} /></Field>
        <Field label="Sales tax withheld (Eleventh Schedule)"><input className="input num" inputMode="decimal" value={stw} onChange={(e) => setStw(e.target.value)} /></Field>
        <Field label="Withholding certificate no."><input className="input" value={cert} onChange={(e) => setCert(e.target.value)} placeholder="Can be added when received" /></Field>
      </div></Card>
      <Card title="Allocate to open invoices" actions={invs.length > 0 && <button className="btn !py-1" onClick={() => {
        let left = gross; const a: Record<number, string> = {};
        for (const i of invs) { const take = Decimal.min(left, new Decimal(i.open)); if (take.gt(0)) a[i.id] = take.toFixed(2); left = left.minus(take); }
        setAlloc(a);
      }}>Auto-allocate oldest first</button>}>
        {!customerId ? <div className="px-4 py-3 text-[13px] text-muted">Choose a customer.</div> : invs.length === 0 ? <div className="px-4 py-3 text-[13px] text-muted">No open invoices. The full amount will be held as an advance from the customer (2030).</div> : (
          <table className="table"><thead><tr><th>Invoice</th><th>Date</th><th className="num">Open</th><th className="num w-[160px]">Allocate</th></tr></thead>
            <tbody>{invs.map((i) => <tr key={i.id}><td className="code">{i.number}</td><td>{fmtDate(i.date)}</td><td className="num">{formatMoney(i.open)}</td>
              <td><input className="input num" inputMode="decimal" value={alloc[i.id] ?? ""} onChange={(e) => setAlloc((a) => ({ ...a, [i.id]: e.target.value }))} /></td></tr>)}</tbody></table>)}
        <div className="flex justify-end gap-8 border-t border-line px-4 py-3 text-[13px]">
          <span>Gross settled <b className="num">{formatMoney(gross)}</b></span><span>Allocated <b className="num">{formatMoney(allocated)}</b></span>
          <span>Unallocated → advance <b className="num">{formatMoney(gross.minus(allocated))}</b></span>
        </div>
      </Card>
      {error && <Notice tone="bad">{error}</Notice>}
      <div className="flex justify-end gap-2">
        <button className="btn" onClick={() => router.back()}>Cancel</button>
        <button className="btn btn-primary" disabled={pending || !customerId || gross.lte(0) || allocated.gt(gross)} onClick={() => start(async () => {
          const r = await reach(createReceiptAction({ customerId: Number(customerId), receiptDate: date, bankAccountId: Number(bankId), amountReceived: cash || 0, whtDeducted: wht || 0, stWithheld: stw || 0, certificateNo: cert || null, instrumentNo: instr || null,
            allocations: Object.entries(alloc).filter(([, v]) => n(v).gt(0)).map(([k, v]) => ({ invoiceId: Number(k), amount: v })) }));
          if (r.ok) router.push("/ar/receipts"); else setError(r.error);
        })}>{pending ? "Posting…" : "Post receipt"}</button>
      </div>
    </div>
  );
}
