"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { createKeyAction } from "@/app/module-actions";
import { reach } from "@/lib/reach";

/** Makes a key and shows it once: it cannot be shown again, because only a hash is kept. */
export function KeyForm() {
  const router = useRouter(), [key, setKey] = useState<string | null>(null), [error, setError] = useState<string | null>(null), [pending, start] = useTransition();
  return <section className="card mt-4"><header className="border-b border-line px-4 py-2.5"><h2 className="text-[13px] font-semibold text-navy">New key</h2></header>
    {key && <div className="m-4 rounded-md bg-warn-soft px-3 py-2 text-[13px]" role="status">Copy this key now. It will not be shown again.<code className="code mt-1 block select-all break-all">{key}</code></div>}
    <form className="p-4" onSubmit={(e) => { e.preventDefault(); const f = e.currentTarget, v = Object.fromEntries([...new FormData(f).entries()].map(([k, x]) => [k, String(x)])); setError(null); setKey(null); start(async () => { const r = await reach(createKeyAction(v)); if (!r.ok) setError(r.error); else { setKey(r.data); f.reset(); router.refresh(); } }); }}>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-4"><label className="block md:col-span-2"><span className="label">System that will use it</span><input name="name" required className="input" placeholder="Online shop" /></label><label className="block"><span className="label">It may</span><select name="canWrite" className="select" defaultValue="no"><option value="no">Read only</option><option value="yes">Read and send events</option></select></label><label className="block"><span className="label">Expires (optional)</span><input name="expiresOn" type="date" className="input" /></label></div>
      <div className="mt-4 flex items-center justify-end gap-3">{error && <span role="alert" className="mr-auto text-[13px] text-bad">{error}</span>}<button className="btn btn-primary" disabled={pending}>{pending ? "Working…" : "Make key"}</button></div></form></section>;
}
