"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { newTaxCodeVersionAction } from "@/app/actions";
import { Field } from "@/components/ui";
import { reach } from "@/lib/reach";

export function NewVersionForm({ codes }: { codes: string[] }) {
  const router = useRouter();
  const [code, setCode] = useState(codes[0] ?? ""); const [rate, setRate] = useState(""); const [from, setFrom] = useState(""); const [ref, setRef] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="grid grid-cols-1 items-end gap-3 p-4 md:grid-cols-5">
      <Field label="Tax code"><select className="select" value={code} onChange={(e) => setCode(e.target.value)}>{codes.map((c) => <option key={c}>{c}</option>)}</select></Field>
      <Field label="New rate %"><input className="input" value={rate} onChange={(e) => setRate(e.target.value)} /></Field>
      <Field label="Effective from"><input type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
      <Field label="Legal reference (SRO / Finance Act)"><input className="input" value={ref} onChange={(e) => setRef(e.target.value)} /></Field>
      <div><button className="btn btn-primary" disabled={pending || !rate || !from || !ref} onClick={() => start(async () => {
        const r = await reach(newTaxCodeVersionAction(code, rate, from, ref));
        setMsg(r.ok ? { ok: true, text: `${code} v${(r.data as { version: number }).version} created.` } : { ok: false, text: r.error });
        if (r.ok) router.refresh();
      })}>Add version</button></div>
      {msg && <div className={`md:col-span-5 text-[12.5px] ${msg.ok ? "text-brand" : "text-bad"}`}>{msg.text}</div>}
    </div>
  );
}
