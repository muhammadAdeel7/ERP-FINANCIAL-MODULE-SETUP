"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { Lookups } from "@/lib/lookups";
import { previewBillAction, saveBillAction } from "@/app/actions";
import { Card, Field, Notice } from "@/components/ui";
import { LineEditor, TaxModeSwitch, TaxPreviewPanel, autoTax, blankLine, manualTaxInput, usePreview, type DocLine, type ManualTax } from "@/components/doc-form";
import { reach } from "@/lib/reach";

/** A saved draft being edited (from /ap/bills/[id]/edit). */
export type BillDraft = {
  id: number; vendorId: number; billDate: string; dueDate: string | null; supplierInvoiceNo: string; supplierFbrInvoiceNo: string | null;
  whtCategoryId: number | null; locationId: number | null; departmentId: number | null; projectId: number | null; lines: DocLine[];
  taxOverrides: Record<string, string> | null; taxOverrideReason: string | null;
};

export function BillForm({ lookups, defaultDate, draft }: { lookups: Lookups; defaultDate: string; draft?: BillDraft }) {
  const router = useRouter();
  const s = (v: number | string | null | undefined) => (v == null ? "" : String(v));
  const [vendorId, setVendorId] = useState(s(draft?.vendorId));
  const [date, setDate] = useState(draft?.billDate ?? defaultDate);
  const [dueDate, setDueDate] = useState(s(draft?.dueDate));
  const [supInv, setSupInv] = useState(draft?.supplierInvoiceNo ?? "");
  const [supFbr, setSupFbr] = useState(s(draft?.supplierFbrInvoiceNo));
  const [whtId, setWhtId] = useState(s(draft?.whtCategoryId));
  const [locationId, setLocationId] = useState(draft ? s(draft.locationId) : lookups.locations[0] ? String(lookups.locations[0].id) : "");
  const [departmentId, setDepartmentId] = useState(s(draft?.departmentId));
  const [projectId, setProjectId] = useState(s(draft?.projectId));
  const [lines, setLines] = useState<DocLine[]>(draft?.lines ?? [blankLine()]);
  const [manual, setManual] = useState<ManualTax>(draft?.taxOverrides ? { on: true, overrides: draft.taxOverrides, reason: draft.taxOverrideReason ?? "" } : autoTax());
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const vendor = lookups.vendors.find((v) => String(v.id) === vendorId);
  const ok = vendorId && supInv && lines.some((l) => (l.itemId || l.accountId) && Number(l.unitPrice) > 0);
  const input = ok ? {
    vendorId: Number(vendorId), billDate: date, dueDate: dueDate || null, supplierInvoiceNo: supInv, supplierFbrInvoiceNo: supFbr || null,
    whtCategoryId: whtId ? Number(whtId) : vendor?.whtCategoryId ?? null, locationId: locationId ? Number(locationId) : null, departmentId: departmentId ? Number(departmentId) : null, projectId: projectId ? Number(projectId) : null, ...manualTaxInput(manual),
    lines: lines.filter((l) => (l.itemId || l.accountId) && l.unitPrice).map((l) => ({ itemId: l.itemId ? Number(l.itemId) : null, description: l.description, kind: l.kind, quantity: l.quantity, unitPrice: l.unitPrice, accountId: l.accountId ? Number(l.accountId) : null })),
  } : null;
  const { preview, error: pErr } = usePreview(input, previewBillAction as never);
  return (
    <div className="space-y-4">
      <Card><div className="grid grid-cols-1 gap-3 p-4 md:grid-cols-4">
        <Field label="Vendor"><select className="select" value={vendorId} onChange={(e) => { setVendorId(e.target.value); setWhtId(""); }}><option value="">Select vendor…</option>{lookups.vendors.map((v) => <option key={v.id} value={v.id}>{v.code} · {v.name}</option>)}</select></Field>
        <Field label="Bill date"><input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="Supplier's invoice no."><input className="input" value={supInv} onChange={(e) => setSupInv(e.target.value)} /></Field>
        <Field label="Supplier's FBR invoice no."><input className="input" value={supFbr} onChange={(e) => setSupFbr(e.target.value)} placeholder="Needed to claim input tax" /></Field>
        <Field label="Withholding category (at payment)"><select className="select" value={whtId || (vendor?.whtCategoryId ? String(vendor.whtCategoryId) : "")} onChange={(e) => setWhtId(e.target.value)}><option value="">None</option>{lookups.wht.filter((w) => !w.code.startsWith("ST_")).map((w) => <option key={w.id} value={w.id}>{w.section} · {w.name}</option>)}</select></Field>
        <Field label="Due date (default: vendor terms)"><input type="date" className="input" value={dueDate} onChange={(e) => setDueDate(e.target.value)} /></Field>
        <Field label="Location"><select className="select" value={locationId} onChange={(e) => setLocationId(e.target.value)}><option value="">—</option>{lookups.locations.map((x) => <option key={x.id} value={x.id}>{x.code} · {x.name}</option>)}</select></Field>
        <Field label="Department"><select className="select" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}><option value="">—</option>{lookups.departments.map((x) => <option key={x.id} value={x.id}>{x.code} · {x.name}</option>)}</select></Field>
        <Field label="Project"><select className="select" value={projectId} onChange={(e) => setProjectId(e.target.value)}><option value="">—</option>{lookups.projects.map((x) => <option key={x.id} value={x.id}>{x.code} · {x.name}</option>)}</select></Field>
      </div></Card>
      <Card title="Lines" actions={<button className="btn !py-1" onClick={() => setLines((l) => [...l, blankLine()])}>Add line</button>}>
        <LineEditor lines={lines} setLines={setLines} lookups={lookups} showAccount="expense" />
      </Card>
      <Card title="Tax and supplier checks" actions={<TaxModeSwitch manual={manual} setManual={setManual} />}><TaxPreviewPanel preview={preview} error={pErr} kind="purchase" manual={manual} setManual={setManual} /></Card>
      {error && <Notice tone="bad">{error}</Notice>}
      <div className="flex justify-end gap-2">
        <button className="btn" onClick={() => router.back()}>Cancel</button>
        <button className="btn btn-primary" disabled={!input || pending || !!pErr} onClick={() => start(async () => {
          const r = await reach(saveBillAction(input!, draft?.id));
          if (r.ok) router.push(`/ap/bills/${r.data}`); else setError(r.error);
        })}>{pending ? "Saving…" : draft ? "Save changes" : "Save draft"}</button>
      </div>
    </div>
  );
}
