"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { Lookups } from "@/lib/lookups";
import { previewInvoiceAction, saveInvoiceAction } from "@/app/actions";
import { Card, Field, Notice } from "@/components/ui";
import { LineEditor, TaxModeSwitch, TaxPreviewPanel, autoTax, blankLine, manualTaxInput, usePreview, type DocLine, type ManualTax } from "@/components/doc-form";
import { reach } from "@/lib/reach";

/** A saved draft being edited (from /ar/invoices/[id]/edit). */
export type InvoiceDraft = {
  id: number; number: string; customerId: number; originalInvoiceId: number | null; txnType: string; invoiceDate: string; dueDate: string;
  placeOfSupply: string; locationId: number | null; projectId: number | null; reference: string | null; lines: DocLine[];
  taxOverrides: Record<string, string> | null; taxOverrideReason: string | null; dueDateIsDefault: boolean; goodsMoved: boolean;
};

const PROVINCES = [["", "Customer's province"], ["sindh", "Sindh (SRB)"], ["punjab", "Punjab (PRA)"], ["kp", "Khyber Pakhtunkhwa (KPRA)"], ["balochistan", "Balochistan (BRA)"], ["ict", "Islamabad (ICT)"]];

export function InvoiceForm({ lookups, defaultDate, docType, original, postedInvoices, draft }: {
  lookups: Lookups; defaultDate: string; docType: "invoice" | "credit_note" | "debit_note";
  original: { id: number; number: string; customerId: number; txnType: string; lines: DocLine[] } | null;
  postedInvoices: { id: number; number: string; customerId: number }[];
  draft?: InvoiceDraft;
}) {
  const router = useRouter();
  const [customerId, setCustomerId] = useState(draft ? String(draft.customerId) : original ? String(original.customerId) : "");
  const [originalId, setOriginalId] = useState(draft?.originalInvoiceId ? String(draft.originalInvoiceId) : original ? String(original.id) : "");
  const [txnType, setTxnType] = useState(draft?.txnType ?? original?.txnType ?? "sale");
  const [date, setDate] = useState(draft?.invoiceDate ?? defaultDate);
  const [dueDate, setDueDate] = useState(draft && !draft.dueDateIsDefault ? draft.dueDate : "");
  const [place, setPlace] = useState(draft?.placeOfSupply ?? "");
  const [locationId, setLocationId] = useState(draft ? (draft.locationId ? String(draft.locationId) : "") : lookups.locations[0] ? String(lookups.locations[0].id) : "");
  const [projectId, setProjectId] = useState(draft?.projectId ? String(draft.projectId) : "");
  const [reference, setReference] = useState(draft?.reference ?? "");
  const [lines, setLines] = useState<DocLine[]>(draft?.lines ?? original?.lines ?? [blankLine()]);
  const [manual, setManual] = useState<ManualTax>(draft?.taxOverrides ? { on: true, overrides: draft.taxOverrides, reason: draft.taxOverrideReason ?? "" } : autoTax());
  const [goodsMoved, setGoodsMoved] = useState(draft?.goodsMoved ?? docType !== "debit_note");
  const holdsStock = lines.some((l) => lookups.items.find((i) => String(i.id) === l.itemId)?.stocked);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const valid = customerId && lines.some((l) => (l.itemId || l.description) && Number(l.unitPrice) > 0) && (docType === "invoice" || originalId);
  const input = valid ? {
    docType, txnType: txnType as "sale", customerId: Number(customerId), invoiceDate: date, dueDate: dueDate || null,
    placeOfSupply: (place || null) as never, locationId: locationId ? Number(locationId) : null, projectId: projectId ? Number(projectId) : null,
    originalInvoiceId: originalId ? Number(originalId) : null, reference: reference || null, goodsMoved, ...manualTaxInput(manual),
    lines: lines.filter((l) => (l.itemId || l.description) && l.unitPrice).map((l) => ({ itemId: l.itemId ? Number(l.itemId) : null, description: l.description, kind: l.kind, quantity: l.quantity, unitPrice: l.unitPrice })),
  } : null;
  const { preview, error: pErr } = usePreview(input, previewInvoiceAction as never);

  return (
    <div className="space-y-4">
      <Card>
        <div className="grid grid-cols-1 gap-3 p-4 md:grid-cols-4">
          <Field label="Customer"><select className="select" value={customerId} onChange={(e) => setCustomerId(e.target.value)} disabled={!!original || (!!draft && docType !== "invoice")}>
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
          <Field label="Project"><select className="select" value={projectId} onChange={(e) => setProjectId(e.target.value)}><option value="">—</option>{lookups.projects.map((x) => <option key={x.id} value={x.id}>{x.code} · {x.name}</option>)}</select></Field>
          <Field label="Customer reference / PO"><input className="input" value={reference} onChange={(e) => setReference(e.target.value)} /></Field>
        </div>
      </Card>
      <Card title="Lines" actions={<button className="btn !py-1" onClick={() => setLines((l) => [...l, blankLine()])}>Add line</button>}>
        <LineEditor lines={lines} setLines={setLines} lookups={lookups} />
        {docType !== "invoice" && holdsStock && <label className="flex items-center gap-2 border-t border-line px-4 py-3 text-[13px]"><input type="checkbox" checked={goodsMoved} onChange={(e) => setGoodsMoved(e.target.checked)} />{docType === "credit_note" ? "Goods came back into stock (untick if only the price is changing)" : "More goods left stock with this note"}</label>}
      </Card>
      <Card title="Tax" actions={<TaxModeSwitch manual={manual} setManual={setManual} />}><TaxPreviewPanel preview={preview} error={pErr} kind="sale" manual={manual} setManual={setManual} /></Card>
      {error && <Notice tone="bad">{error}</Notice>}
      <div className="flex justify-end gap-2">
        <button className="btn" onClick={() => router.back()}>Cancel</button>
        <button className="btn btn-primary" disabled={!input || pending || !!pErr} onClick={() => start(async () => {
          const r = await reach(saveInvoiceAction(input!, draft?.id));
          if (r.ok) router.push(`/ar/invoices/${r.data}`); else setError(r.error);
        })}>{pending ? "Saving…" : draft ? "Save changes" : "Save draft"}</button>
      </div>
    </div>
  );
}
