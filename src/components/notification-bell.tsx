"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { Note } from "@/domain/notifications";
import { markReadAction } from "@/app/notification-actions";
import { reach } from "@/lib/reach";
import { Icon } from "./icons";
import { Popover, useOutside } from "./shell";
import { fmtDate } from "./ui";

type Notes = { unread: number; items: Note[] };
const EVERY = 30_000;

/** Messages for the signed-in person. New ones appear by themselves while the page is open. */
export function NotificationBell({ initial }: { initial: Notes }) {
  const [notes, setNotes] = useState(initial);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const ref = useOutside(close);
  useEffect(() => setNotes(initial), [initial]);
  useEffect(() => {
    const check = async () => {
      if (document.hidden) return;
      try {
        const r = await fetch("/notifications", { cache: "no-store" });
        if (r.ok && r.headers.get("content-type")?.includes("json")) setNotes(await r.json());
      } catch { /* offline: try again next time */ }
    };
    const timer = setInterval(check, EVERY);
    document.addEventListener("visibilitychange", check);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", check); };
  }, []);
  const read = (id?: number) => {
    setNotes((n) => ({ unread: id === undefined ? 0 : n.items.some((i) => i.id === id && !i.read) ? n.unread - 1 : n.unread, items: n.items.map((i) => (id === undefined || i.id === id ? { ...i, read: true } : i)) }));
    void reach(markReadAction(id));
  };
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="menu" aria-label={notes.unread ? `Notifications, ${notes.unread} new` : "Notifications"}
        className={`relative grid h-9 w-9 place-items-center rounded-full transition-colors duration-200 ${open ? "bg-brand-soft text-navy" : "text-soft-ink hover:bg-hover hover:text-navy"}`}>
        <Icon name="bell" size={19} />
        {notes.unread > 0 && <span className="absolute -right-0.5 -top-0.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-bad-fill px-1 text-[11px] font-semibold text-white ring-2 ring-panel">{notes.unread > 99 ? "99+" : notes.unread}</span>}
      </button>
      <Popover open={open} className="origin-top-right max-sm:!fixed max-sm:inset-x-4 max-sm:top-16 sm:right-0 sm:top-12 sm:w-[360px]">
        <div className="flex items-center justify-between px-3 pb-2 pt-1">
          <span className="text-[14px] font-semibold text-navy">Notifications</span>
          {notes.unread > 0 && <button type="button" onClick={() => read()} className="rounded-full px-2.5 py-1 text-[12.5px] text-brand transition-colors duration-200 hover:bg-brand-soft hover:text-navy">Mark all as read</button>}
        </div>
        {notes.items.length === 0 ? <p className="px-3 pb-4 pt-2 text-[13px] text-muted">No notifications yet.</p> : (
          <ul className="max-h-[min(380px,60vh)] overflow-y-auto">
            {notes.items.map((n) => (
              <li key={n.id}>
                <Link href={n.href} onClick={() => { if (!n.read) read(n.id); setOpen(false); }} className="flex gap-3 rounded-2xl px-3 py-2.5 transition-colors duration-200 hover:bg-hover">
                  <span className={`mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full ${n.read ? "bg-faint text-muted" : "bg-bad-soft text-bad"}`}><Icon name="close" size={15} /></span>
                  <span className="min-w-0 flex-1">
                    <span className={`block text-[13.5px] leading-snug ${n.read ? "text-ink" : "font-semibold text-navy"}`}>{n.title}{!n.read && <span className="sr-only"> (new)</span>}</span>
                    {n.body && <span className="mt-0.5 line-clamp-3 block break-words text-[13px] text-ink">{n.body}</span>}
                    <span className="mt-0.5 block text-[12px] text-muted">{n.from} · {fmtDate(n.at)}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Popover>
    </div>
  );
}
