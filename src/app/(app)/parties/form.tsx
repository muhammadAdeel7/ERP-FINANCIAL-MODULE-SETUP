"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { savePartyAction } from "@/app/actions";
import type { PartyInput } from "@/domain/parties";
import { Card, Field, Notice } from "@/components/ui";
import { reach } from "@/lib/reach";

export function PartyForm({ initial, id, wht }: { initial: PartyInput; id?: number; wht: { id: number; section: string; name: string }[] }) {
  const router = useRouter();
  const [p, setP] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const set = <K extends keyof PartyInput>(k: K, v: PartyInput[K]) => setP((x) => ({ ...x, [k]: v }));
  const txt = (k: keyof PartyInput, label: string, ph?: string) => (
    <Field label={label}><input className="input" placeholder={ph} value={(p[k] as string | null | undefined) ?? ""} onChange={(e) => set(k, e.target.value as never)} /></Field>);
  const chk = (k: keyof PartyInput, label: string) => (
    <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={!!p[k]} onChange={(e) => set(k, e.target.checked as never)} />{label}</label>);
  return (
    <div className="space-y-4">
      <Card title="Identity"><div className="grid grid-cols-1 gap-3 p-4 md:grid-cols-4">
        {txt("code", "Code")}
        <Field label="Legal name" className="md:col-span-2"><input className="input" value={p.legalName} onChange={(e) => set("legalName", e.target.value)} /></Field>
        <Field label="Registration type"><select className="select" value={p.registrationType} onChange={(e) => set("registrationType", e.target.value as never)}><option value="company">Company</option><option value="aop">AOP / partnership</option><option value="individual">Individual</option></select></Field>
        <div className="flex items-end gap-5 md:col-span-4">{chk("isCustomer", "Customer")}{chk("isVendor", "Vendor")}{chk("isNonResident", "Non-resident (reverse charge on services)")}</div>
      </div></Card>
      <Card title="Tax registration"><div className="grid grid-cols-1 gap-3 p-4 md:grid-cols-4">
        {txt("ntn", "NTN", "1234567-8")}{txt("cnic", "CNIC (individuals)", "12345-1234567-1")}{txt("strn", "STRN (FBR sales tax)", "13 digits")}
        <div className="flex items-end">{chk("isSalesTaxRegistered", "Registered for sales tax")}</div>
        <Field label="Provincial authority"><select className="select" value={(p.provincialAuthority as string | null | undefined) ?? ""} onChange={(e) => set("provincialAuthority", (e.target.value || null) as never)}><option value="">None</option>{["SRB", "PRA", "KPRA", "BRA", "ICT"].map((j) => <option key={j}>{j}</option>)}</select></Field>
        {txt("provincialRegNo", "Provincial registration no.")}
        <Field label="Province"><select className="select" value={p.province} onChange={(e) => set("province", e.target.value as never)}>{["sindh", "punjab", "kp", "balochistan", "ict", "gb", "ajk", "foreign"].map((x) => <option key={x} value={x}>{x}</option>)}</select></Field>
        <Field label="Active Taxpayer List"><select className="select" value={p.atlStatus} onChange={(e) => set("atlStatus", e.target.value as never)}><option value="active">Active</option><option value="inactive">Inactive</option><option value="unknown">Not checked</option></select></Field>
        <Field label="ATL checked on"><input type="date" className="input" value={p.atlCheckedOn ?? ""} onChange={(e) => set("atlCheckedOn", e.target.value)} /></Field>
        <Field label="Default withholding (vendors)"><select className="select" value={String(p.defaultWhtCategoryId ?? "")} onChange={(e) => set("defaultWhtCategoryId", (e.target.value ? Number(e.target.value) : null) as never)}><option value="">None</option>{wht.map((w) => <option key={w.id} value={w.id}>{w.section} · {w.name}</option>)}</select></Field>
        <div className="flex items-end md:col-span-2">{chk("onSimulatedInvoiceRegister", "On FBR's simulated-invoice register (blocks input tax)")}</div>
      </div></Card>
      <Card title="Terms and contact"><div className="grid grid-cols-1 gap-3 p-4 md:grid-cols-4">
        <Field label="Payment terms (days)"><input className="input" type="number" value={String(p.paymentTermsDays)} onChange={(e) => set("paymentTermsDays", Number(e.target.value))} /></Field>
        {txt("creditLimit", "Credit limit (customers)")}{txt("email", "Email")}{txt("phone", "Phone")}
        <Field label="Address" className="md:col-span-4"><input className="input" value={p.address ?? ""} onChange={(e) => set("address", e.target.value)} /></Field>
      </div></Card>
      {error && <Notice tone="bad">{error}</Notice>}
      <div className="flex justify-end gap-2"><button className="btn" onClick={() => router.back()}>Cancel</button>
        <button className="btn btn-primary" disabled={pending} onClick={() => start(async () => { const r = await reach(savePartyAction(p, id)); if (r.ok) router.push("/parties" + (p.isCustomer && !p.isVendor ? "?type=customer" : p.isVendor && !p.isCustomer ? "?type=vendor" : "")); else setError(r.error); })}>{pending ? "Saving…" : "Save"}</button></div>
    </div>
  );
}
