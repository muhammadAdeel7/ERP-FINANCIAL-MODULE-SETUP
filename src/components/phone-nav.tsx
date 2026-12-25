"use client";
/** Phones: the bar at the bottom of the screen (Home, Approvals, Search, Dashboards, Menu) and the full-screen search it opens. */
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { dashboardsFor } from "@/lib/responsibilities";
import { Icon, iconFor, type IconName } from "./icons";
import { openMenu, rememberResponsibility, useFunctions } from "./shell";

const tab = "flex min-w-0 flex-1 flex-col items-center gap-0.5 pt-1.5 text-[11px] transition-colors duration-200";

function Tab({ icon, label, on, badge = 0 }: { icon: IconName; label: string; on?: boolean; badge?: number }) {
  return (<>
    <span className={`relative grid h-8 w-14 place-items-center rounded-full transition-colors duration-200 ${on ? "bg-brand-soft" : ""}`}>
      <Icon name={icon} size={20} />
      {badge > 0 && <span className="absolute right-1.5 top-0 grid h-4 min-w-4 place-items-center rounded-full bg-bad-fill px-1 text-[10px] font-semibold text-white" aria-label={`${badge} waiting for you`}>{badge}</span>}
    </span>
    <span className={on ? "font-semibold" : ""}>{label}</span>
  </>);
}

export function PhoneNav({ allowed, role, waiting }: { allowed: string[]; role: string; waiting: number }) {
  const path = usePathname(), router = useRouter(), sheet = useRef<HTMLDialogElement>(null), [q, setQ] = useState("");
  const all = useFunctions(allowed, role), find = q.trim().toLowerCase(), hits = find ? all.filter((x) => `${x.label} ${x.where}`.toLowerCase().includes(find)) : all;
  const go = (h: (typeof all)[number]) => { if (h.resp) rememberResponsibility(h.resp); sheet.current?.close(); router.push(h.href); };
  const look = (on: boolean) => `${tab} ${on ? "text-navy" : "text-muted"}`, boards = path.startsWith("/dashboards"), approvals = path.startsWith("/approvals");
  return (<>
    <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-40 flex border-t border-line bg-panel/95 px-1 pb-[max(6px,env(safe-area-inset-bottom))] backdrop-blur-md md:hidden">
      <Link href="/" aria-current={path === "/" ? "page" : undefined} className={look(path === "/")}><Tab icon="home" label="Home" on={path === "/"} /></Link>
      <Link href="/approvals" aria-current={approvals ? "page" : undefined} className={look(approvals)}><Tab icon="check" label="Approvals" on={approvals} badge={waiting} /></Link>
      <button type="button" aria-haspopup="dialog" className={look(false)} onClick={() => { setQ(""); sheet.current?.showModal(); }}><Tab icon="search" label="Search" /></button>
      {dashboardsFor(allowed, role).length > 0 && <Link href={dashboardsFor(allowed, role)[0].href} aria-current={boards ? "page" : undefined} className={look(boards)}><Tab icon="chart" label="Dashboards" on={boards} /></Link>}
      <button type="button" aria-haspopup="dialog" className={look(false)} onClick={openMenu}><Tab icon="menu" label="Menu" /></button>
    </nav>
    <dialog ref={sheet} aria-label="Search functions" className="m-0 h-dvh max-h-none w-screen max-w-none bg-paper text-ink transition-[transform,opacity] duration-250 ease-out starting:open:translate-y-6 starting:open:opacity-0 md:hidden">
      <div className="flex h-full flex-col">
        <form className="flex items-center gap-2 border-b border-line bg-panel p-3" onSubmit={(e) => { e.preventDefault(); if (hits[0]) go(hits[0]); }}>
          <span className="relative flex-1"><Icon name="search" size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search functions…" aria-label="Search functions" enterKeyHint="go" className="h-11 w-full rounded-full border border-line bg-field pl-10 pr-4 text-[16px] outline-none focus:border-brand" /></span>
          <button type="button" className="h-11 px-2 text-[14px] font-medium text-brand" onClick={() => sheet.current?.close()}>Cancel</button>
        </form>
        <ul className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2 pb-8">
          {hits.length === 0 && <li className="px-4 py-10 text-center text-[14px] text-muted">Nothing matches “{q.trim()}”.</li>}
          {hits.map((h) => <li key={h.href}><button type="button" onClick={() => go(h)} className="flex w-full items-center gap-3.5 rounded-2xl px-3 py-2.5 text-left active:bg-hover">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-brand-soft text-brand"><Icon name={iconFor(h.href)} size={18} /></span>
            <span className="min-w-0 leading-tight"><span className="block truncate text-[15px]">{h.label}</span><span className="mt-0.5 block truncate text-[12.5px] text-muted">{h.where}</span></span></button></li>)}
        </ul>
      </div>
    </dialog>
  </>);
}
