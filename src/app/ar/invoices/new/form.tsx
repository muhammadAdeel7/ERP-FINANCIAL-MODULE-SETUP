"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { Lookups } from "@/lib/lookups";
import { previewInvoiceAction, saveInvoiceAction } from "@/app/actions";
import { Card, Field, Notice } from "@/components/ui";
import { LineEditor, TaxPreviewPanel, blankLine, usePreview, type DocLine } from "@/components/doc-form";

const PROVINCES = [["", "Customer's province"], ["sindh", "Sindh (SRB)"], ["punjab", "Punjab (PRA)"], ["kp", "Khyber Pakhtunkhwa (KPRA)"], ["balochistan", "Balochistan (BRA)"], ["ict", "Islamabad (ICT)"]];

export function InvoiceForm({ lookups, defaultDate, docType, original, postedInvoices }: {
  lookups: Lookups; defaultDate: string; docType: "invoice" | "credit_note" | "debit_note";
  original: { id: number; number: string; customerId: number; txnType: string; lines: DocLine[] } | null;
  postedInvoices: { id: number; number: string; customerId: number }[];
}) {
  const router = useRouter();
  const [customerId, setCustomerId] = useState(original ? String(original.customerId) : "");
  const [originalId, setOriginalId] = useState(original ? String(original.id) : "");
  const [txnType, setTxnType] = useState(original?.txnType ?? "sale");
  const [date, setDate] = useState(defaultDate);
  const [dueDate, setDueDate] = useState("");
  const [place, setPlace] = useState("");
  const [locationId, setLocationId] = useState(lookups.locations[0] ? String(lookups.locations[0].id) : "");
  const [departmentId, setDepartmentId] = useState("");
  const [reference, setReference] = useState("");
  const [lines, setLines] = useState<DocLine[]>(original?.lines ?? [blankLine()]);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const valid = customerId && lines.some((l) => (l.itemId || l.description) && Number(l.unitPrice) > 0) && (docType === "invoice" || originalId);
  const input = valid ? {
    docType, txnType: txnType as "sale", customerId: Number(customerId), invoiceDate: date, dueDate: dueDate || null,
    placeOfSupply: (place || null) as never, locationId: locationId ? Number(locationId) : null, departmentId: departmentId ? Number(departmentId) : null,
    originalInvoiceId: originalId ? Number(originalId) : null, reference: reference || null,
    lines: lines.filter((l) => (l.itemId || l.description) && l.unitPrice).map((l) => ({ itemId: l.itemId ? Number(l.itemId) : null, description: l.description, kind: l.kind, quantity: l.quantity, unitPrice: l.unitPrice })),
  } : null;
  const { preview, error: pErr } = usePreview(input, previewInvoiceAction as never);

  return (
    <div className="space-y-4">
      <Card>
        <div className="grid grid-cols-1 gap-3 p-4 md:grid-cols-4">
          <Field label="Customer"><select className="select" value={customerId} onChange={(e) => setCustomerId(e.target.value)} disabled={!!original}>
            <option value="">Select customer…</option>{lookups.customers.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</select></Field>
          {docType === "invoice"
            ? <Field label="Transaction type"><select className="select" value={txnType} onChange={(e) => setTxnType(e.target.value)}>
                <option value="sale">Taxable sale</option><option value="exempt">Exempt supply</option><option value="advance">Advance receipt invoice</option><option value="export">Export (zero-rated)</option></select></Field>
            : <Field label="Original invoice"><select className="select" value={originalId} onChange={(e) => setOriginalId(e.target.value)} disabled={!!original}>
                <option value="">Select…</option>{postedInvoices.filter((p) => !customerId || String(p.customerId) === customerId).map((p) => <option key={p.id} value={p.id}>{p.number}</option>)}</select></Field>}
          <Field label="Date"><input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Due date (default: customer terms)"><input type="date" className="input" value={dueDate} onChange={(e) => setDueDate(e.target.value)} /></Field>
          <Field label="Place of supply (services)"><select className="select" value={place} onChange={(e) => setPlace(e.target.value)}>{PROVINCES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
          <Field label="Location"><select className="select" value={locationId} onChange={(e) => setLocationId(e.target.value)}><option value="">—</option>{lookups.locations.map((x) => <option key={x.id} value={x.id}>{x.code} · {x.name}</option>)}</select></Field>
          <Field label="Department"><select className="select" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}><option value="">—</option>{lookups.departments.map((x) => <option key={x.id} value={x.id}>{x.code} · {x.name}</option>)}</select></Field>
          <Field label="Customer reference / PO"><input className="input" value={reference} onChange={(e) => setReference(e.target.value)} /></Field>
        </div>
      </Card>
      <Card title="Lines" actions={<button className="btn !py-1" onClick={() => setLines((l) => [...l, blankLine()])}>Add line</button>}>
        <LineEditor lines={lines} setLines={setLines} lookups={lookups} />
      </Card>
      <Card title="Tax calculation (live)"><TaxPreviewPanel preview={preview} error={pErr} kind="sale" /></Card>
      {error && <Notice tone="bad">{error}</Notice>}
      <div className="flex justify-end gap-2">
        <button className="btn" onClick={() => router.back()}>Cancel</button>
        <button className="btn btn-primary" disabled={!input || pending || !!pErr} onClick={() => start(async () => {
          const r = await saveInvoiceAction(input!);
          if (r.ok) router.push(`/ar/invoices/${r.data}`); else setError(r.error);
        })}>{pending ? "Saving…" : "Save draft"}</button>
      </div>
    </div>
  );
}
