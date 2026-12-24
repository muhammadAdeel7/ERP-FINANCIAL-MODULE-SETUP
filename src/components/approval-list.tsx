"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import type { InboxItem, InboxKind } from "@/domain/approval-inbox";
import { decideAction } from "@/app/approval-actions";
import { withdrawRequestAction } from "@/app/actions";
import { Icon, iconFor, type IconName } from "./icons";
import { Money } from "./ui";
import { reach } from "@/lib/reach";

type Row = InboxItem & { label: string; effect: string };
const key = (i: InboxItem) => `${i.kind}-${i.id}`;
const ICON: Partial<Record<InboxKind, IconName>> = { group: "sitemap", time: "calendar", request: "lock", register: "list" };
const pill = "rounded-full px-4 py-2 text-[13px] font-semibold transition-colors duration-200 disabled:opacity-60";
const navy = `${pill} bg-[#24477a] text-white hover:bg-[#1b3966]`;
const plain = `${pill} border border-line bg-panel text-ink hover:border-edge hover:bg-brand-soft hover:text-navy`;
const ago = (days: number) => (days === 0 ? "today" : days === 1 ? "1 day ago" : `${days} days ago`);

/** Items to decide. Approve and Reject open a short confirmation in place, which says what will happen. */
export function ApprovalList({ items }: { items: Row[] }) {
  const [kind, setKind] = useState<InboxKind | "">("");
  const [open, setOpen] = useState<{ key: string; approve: boolean } | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState<{ ok: boolean; text: string; href?: string } | null>(null);
  const [busy, start] = useTransition();
  const kinds = [...new Map(items.map((i) => [i.kind, i.label])).entries()];
  const shown = kind && kinds.some(([k]) => k === kind) ? items.filter((i) => i.kind === kind) : items;

  const ask = (i: Row, approve: boolean) => { setOpen({ key: key(i), approve }); setNote(""); setError(""); setDone(null); };
  const send = (i: Row, approve: boolean) => start(async () => {
    setError("");
    const r = await reach(decideAction(i.kind, i.id, approve, note));
    if (!r.ok) { setError(r.error); return; }
    setOpen(null);
    const post = approve && i.last && (i.kind === "journal" || i.kind === "payment");
    setDone({ ok: true, text: !approve ? `${i.title} rejected.` : i.last ? `${i.title} approved.` : `${i.title} signed. It now needs the next signature.`, href: post ? i.href : undefined });
  });
  const withdraw = (i: Row) => start(async () => { const r = await reach(withdrawRequestAction(i.id)); setDone(r.ok ? { ok: true, text: `${i.title} withdrawn.` } : { ok: false, text: r.error }); });

  return (
    <div>
      <div role="status" aria-live="polite">
        {done && <p className={`mx-3 mb-2 rounded-2xl px-4 py-2.5 text-[13px] ${done.ok ? "bg-good-soft text-good" : "bg-bad-soft text-bad"}`}>{done.text}{done.href && <> <Link className="font-semibold underline" href={done.href}>Open it to post</Link></>}</p>}
      </div>
      {kinds.length > 1 && (
        <div className="flex flex-wrap gap-2 px-6 pb-3">
          {([["", "All"], ...kinds] as [InboxKind | "", string][]).map(([k, label]) => (
            <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}
              className={`rounded-full px-3.5 py-1.5 text-[13px] transition-colors duration-200 ${kind === k ? "bg-brand-soft font-semibold text-navy" : "text-muted hover:bg-paper hover:text-navy"}`}>{label} {k ? items.filter((i) => i.kind === k).length : items.length}</button>
          ))}
        </div>
      )}
      <ul className="px-3 pb-3">
        {shown.map((i) => {
          const on = open?.key === key(i) ? open : null;
          return (
            <li key={key(i)} className={`rounded-2xl px-3 py-3 transition-colors duration-200 ${on ? "bg-paper" : "hover:bg-paper"}`}>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-brand-soft text-navy"><Icon name={ICON[i.kind] ?? iconFor(i.href)} size={18} /></span>
                <div className="min-w-[180px] flex-1">
                  <div className="text-[14px]"><Link href={i.href} className="font-semibold text-navy hover:underline">{i.title}</Link>{i.text && <span className="text-ink"> {i.text}</span>}</div>
                  <div className="mt-0.5 text-[12.5px] text-muted">{i.label} · {i.mine ? "from you" : `from ${i.by}`} · {ago(i.days)}{i.signature && <> · signature {i.signature}</>}{i.late && <span className="font-semibold text-bad"> · late</span>}</div>
                </div>
                {i.amount && <div className="num text-[15px] font-semibold text-ink"><span className="text-[12px] font-normal text-muted">Rs </span><Money value={i.amount} /></div>}
                {i.blocked ? (
                  <div className="flex items-center gap-3 text-[12.5px] text-muted">{i.blocked}{i.kind === "request" && i.mine && <button type="button" disabled={busy} className={plain} onClick={() => withdraw(i)}>Withdraw</button>}</div>
                ) : !on && (
                  <div className="flex gap-2">
                    {i.canReject && <button type="button" disabled={busy} className={plain} aria-label={`Reject ${i.title}`} onClick={() => ask(i, false)}>Reject</button>}
                    <button type="button" disabled={busy} className={navy} aria-label={`Approve ${i.title}`} onClick={() => ask(i, true)}>Approve</button>
                  </div>
                )}
              </div>
              {on && (
                <form className="mt-3 sm:pl-14" onSubmit={(e) => { e.preventDefault(); send(i, on.approve); }}>
                  {on.approve ? <p className="text-[13px] text-ink">Approve {i.title}? {i.last ? i.effect : "This adds your signature. Another person signs after you."}</p> : (
                    <label className="block text-[13px] text-ink">Why are you rejecting {i.title}?
                      <textarea autoFocus required rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} className="input mt-1.5 !h-auto w-full !rounded-2xl !px-4 !py-2.5" />
                    </label>
                  )}
                  {error && <p role="alert" className="mt-2 text-[13px] text-bad">{error}</p>}
                  <div className="mt-3 flex gap-2">
                    <button autoFocus={on.approve} disabled={busy} className={on.approve ? navy : `${pill} bg-bad-fill text-white hover:opacity-90`}>{busy ? "Working…" : on.approve ? "Yes, approve" : "Reject"}</button>
                    <button type="button" disabled={busy} className={plain} onClick={() => setOpen(null)}>Back</button>
                  </div>
                </form>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
