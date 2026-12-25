"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { RESPONSIBILITIES, canOpen, dashboardsFor, menuFor } from "@/lib/responsibilities";
import { Icon, iconFor, type IconName } from "./icons";

const RESP_COOKIE = "erp_resp";
/** Remember the chosen responsibility in a cookie, so Home opens on it next time. */
export function rememberResponsibility(code: string) {
  document.cookie = `${RESP_COOKIE}=${code}; path=/; max-age=31536000; samesite=lax`;
}
// Small client store: the mobile drawer.
let drawerOpen = false;
const drawerListeners = new Set<() => void>();
const setDrawer = (v: boolean) => { drawerOpen = v; drawerListeners.forEach((l) => l()); };
export const openMenu = () => setDrawer(true);
const useDrawer = () => useSyncExternalStore((cb) => { drawerListeners.add(cb); return () => { drawerListeners.delete(cb); }; }, () => drawerOpen, () => false);

/** Link to a function inside a responsibility; remembers the responsibility so Home opens on it. */
export function RespLink({ resp, href, className, children, ...rest }: { resp: string; href: string; className?: string; children: ReactNode; "aria-current"?: "page" }) {
  return <Link href={href} className={className} onClick={() => rememberResponsibility(resp)} {...rest}>{children}</Link>;
}

/** Records the responsibility shown on Home. */
export function RememberResponsibility({ code }: { code: string }) {
  useEffect(() => { rememberResponsibility(code); }, [code]);
  return null;
}

export function useOutside(onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("mousedown", close); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", esc); };
  }, [onClose]);
  return ref;
}

/** A floating menu that eases open and closed. It stays in the page so closing can be animated; `inert` keeps it out of reach meanwhile. */
export function Popover({ open, className, children }: { open: boolean; className: string; children: ReactNode }) {
  return (
    <div role="menu" inert={!open} className={`ease-smooth absolute z-40 rounded-3xl border border-line bg-panel p-2 shadow-2xl shadow-[#1e3f73]/15 transition-all duration-250 ${open ? "visible translate-y-0 scale-100 opacity-100" : "invisible -translate-y-2 scale-95 opacity-0"} ${className}`}>
      {children}
    </div>
  );
}

function Dropdown({ label, icon, active, children }: { label: ReactNode; icon?: IconName; active?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const path = usePathname();
  const close = useMemo(() => () => setOpen(false), []);
  const ref = useOutside(close);
  useEffect(() => setOpen(false), [path]);
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="menu"
        className={`flex h-9 items-center gap-2 rounded-full px-3.5 text-[13.5px] font-medium transition-colors duration-200 ${open || active ? "bg-brand-soft text-navy" : "text-soft-ink hover:bg-hover hover:text-navy"}`}>
        {icon && <Icon name={icon} size={17} />}{label}<Icon name="chevron" size={14} className={`text-muted transition-transform duration-250 ${open ? "rotate-180" : ""}`} />
      </button>
      <Popover open={open} className="left-0 top-11 min-w-[250px] origin-top-left">{children}</Popover>
    </div>
  );
}
const menuItem = "flex items-center gap-3 rounded-full px-3.5 py-2 text-[13.5px] text-ink transition-colors duration-200 hover:bg-hover hover:text-navy";
const BOARD_ICON: Record<string, IconName> = { "/dashboards": "chart", "/dashboards/my": "plus" };
const menuHead = "px-3 pb-1.5 pt-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted";

/** Header navigation: Home (which lists the modules), Approvals with how many wait for this person, and Dashboards. */
export function TopNav({ allowed, role, waiting }: { allowed: string[]; role: string; waiting: number }) {
  const path = usePathname();
  const boards = dashboardsFor(allowed, role);
  return (
    <nav className="hidden items-center gap-1 md:flex" aria-label="Main">
      <Link href="/" className={`flex h-9 items-center gap-2 rounded-full px-3.5 text-[13.5px] font-medium transition-colors duration-200 ${path === "/" ? "bg-brand-soft text-navy" : "text-soft-ink hover:bg-hover hover:text-navy"}`}>
        <Icon name="home" size={17} />Home
      </Link>
      <Link href="/approvals" className={`flex h-9 items-center gap-2 rounded-full px-3.5 text-[13.5px] font-medium transition-colors duration-200 ${path.startsWith("/approvals") ? "bg-brand-soft text-navy" : "text-soft-ink hover:bg-hover hover:text-navy"}`}>
        <Icon name="check" size={17} />Approvals
        {waiting > 0 && <span className="grid h-5 min-w-5 place-items-center rounded-full bg-[#24477a] px-1.5 text-[11.5px] font-semibold text-white" aria-label={`${waiting} waiting for you`}>{waiting}</span>}
      </Link>
      {boards.length > 0 && (
        <Dropdown label="Dashboards" icon="chart" active={path.startsWith("/dashboards")}>
          <div className={menuHead}>Financial dashboards</div>
          {boards.map((d) => <Link key={d.href} href={d.href} className={menuItem}><Icon name={BOARD_ICON[d.href] ?? "pie"} size={16} className="text-brand" />{d.label}</Link>)}
        </Dropdown>
      )}
    </nav>
  );
}

/** Every function this person can open, for the search boxes. */
export function useFunctions(allowed: string[], role: string) {
  return useMemo(() => {
    const seen = new Set<string>();
    const out: { label: string; href: string; resp?: string; where: string }[] = [];
    for (const r of RESPONSIBILITIES.filter((x) => allowed.includes(x.code)).map((x) => menuFor(x, role))) {
      for (const g of [...r.groups, ...r.setup]) for (const i of g.items) {
        if (seen.has(i.href)) continue; seen.add(i.href);
        out.push({ label: i.label, href: i.href, resp: r.code, where: `${r.short} › ${g.title}` });
      }
    }
    for (const d of dashboardsFor(allowed, role)) out.push({ label: d.label, href: d.href, where: "Dashboards" });
    return out;
  }, [allowed, role]);
}

/** Jump to any function the user has (⌘K / Ctrl K). */
export function FunctionSearch({ allowed, role }: { allowed: string[]; role: string }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const close = useMemo(() => () => setOpen(false), []);
  const ref = useOutside(close);
  const all = useFunctions(allowed, role);
  const hits = q.trim() ? all.filter((x) => `${x.label} ${x.where}`.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 8) : [];
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); input.current?.focus(); } };
    document.addEventListener("keydown", k); return () => document.removeEventListener("keydown", k);
  }, []);
  const go = (h: (typeof all)[number]) => { if (h.resp) rememberResponsibility(h.resp); setQ(""); setOpen(false); router.push(h.href); };
  return (
    <div ref={ref} className="relative hidden w-[240px] lg:block xl:w-[300px]">
      <Icon name="search" size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
      <input ref={input} value={q} placeholder="Search functions…" aria-label="Search functions"
        role="combobox" aria-expanded={open && hits.length > 0} aria-controls="fn-search-list"
        onChange={(e) => { setQ(e.target.value); setSel(0); setOpen(true); }} onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(s + 1, hits.length - 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)); }
          else if (e.key === "Enter" && hits[sel]) { e.preventDefault(); go(hits[sel]); }
        }}
        className="h-9 w-full rounded-lg border border-line bg-tint pl-9 pr-12 text-[13px] outline-none transition placeholder:text-muted focus:border-brand focus:bg-panel focus:ring-4 focus:ring-brand-soft" />
      <kbd className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 rounded border border-line bg-panel px-1.5 text-[10.5px] text-muted">⌘K</kbd>
      {open && hits.length > 0 && (
        <ul id="fn-search-list" role="listbox" className="absolute top-11 z-40 w-full rounded-2xl border border-line bg-panel p-1.5 shadow-xl shadow-[#1e3f73]/12">
          {hits.map((h, i) => (
            <li key={h.href} role="option" aria-selected={i === sel}>
              <button type="button" onMouseEnter={() => setSel(i)} onClick={() => go(h)}
                className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left ${i === sel ? "bg-hover" : ""}`}>
                <Icon name={iconFor(h.href)} size={16} className="text-brand" />
                <span className="min-w-0 leading-tight"><span className="block truncate text-[13px] text-ink">{h.label}</span><span className="block truncate text-[11.5px] text-muted">{h.where}</span></span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const ROLE_LABEL: Record<string, string> = { admin: "Administrator", accountant: "Accountant", approver: "Approver", tax_filer: "Tax filer", viewer: "Viewer" };
const initials = (name: string) => name.split(" ").map((p) => p[0]).slice(0, 2).join("").toUpperCase();

export function UserMenu({ name, email, role, company, mfa, onSignOut }: { name: string; email: string; role: string; company: string; mfa: boolean; onSignOut: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const path = usePathname();
  const close = useMemo(() => () => setOpen(false), []);
  const ref = useOutside(close);
  useEffect(() => setOpen(false), [path]);
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="menu" aria-label={`Account: ${name}`}
        className="flex items-center gap-2.5 rounded-full py-1 pl-1 pr-2 transition-colors duration-200 hover:bg-hover">
        <span className="grid h-8 w-8 place-items-center rounded-full bg-gradient-to-br from-[#3e6ca1] to-[#1e3f73] text-[12px] font-semibold text-white">{initials(name)}</span>
        <span className="hidden text-left leading-tight xl:block"><span className="block text-[13px] font-medium text-ink">{name}</span><span className="block text-[11px] text-muted">{ROLE_LABEL[role] ?? role}</span></span>
        <Icon name="chevron" size={14} className={`text-muted max-[359px]:hidden transition-transform duration-250 ${open ? "rotate-180" : ""}`} />
      </button>
      <Popover open={open} className="right-0 top-12 w-[290px] origin-top-right">
        <div className="mb-1.5 flex items-center gap-3 rounded-2xl bg-[#24477a] p-3.5 text-white">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white text-[14px] font-semibold text-[#24477a]">{initials(name)}</span>
          <span className="min-w-0 leading-tight"><span className="block truncate text-[14.5px] font-semibold">{name}</span><span className="mt-0.5 block truncate text-[12px] text-[#d3e0ef]">{email}</span><span className="block truncate text-[12px] text-[#d3e0ef]">{company}</span></span>
        </div>
        <Link href="/account/security" className={menuItem}><Icon name="shield" size={17} className="text-brand" /><span className="flex-1">Security &amp; 2FA</span>
          <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${mfa ? "bg-good-soft text-good" : "bg-warn-soft text-warn"}`}>{mfa ? "On" : "Off"}</span></Link>
        <Link href="/account/password" className={menuItem}><Icon name="key" size={17} className="text-brand" />Change password</Link>
        <form action={onSignOut}><button className={`${menuItem} w-full hover:bg-bad-soft hover:text-bad`}><Icon name="logout" size={17} className="text-bad" />Sign out</button></form>
      </Popover>
    </div>
  );
}
/** Tablets: opens the side menu as a drawer. Phones have Menu in the bottom bar. */
export function MenuButton() {
  return (
    <button type="button" onClick={() => setDrawer(true)} className="hidden h-9 w-9 place-items-center rounded-lg text-navy hover:bg-hover md:grid lg:hidden" aria-label="Open menu">
      <Icon name="menu" size={20} />
    </button>
  );
}

// ── Side menu: administration and help only. Every other function is on Home and in the search box. ──
// One flat navy with white text; the open page is a white bar with navy text.
const SIDE_GROUPS = [
  { title: "Users", items: [
    { label: "User access", href: "/setup/users" },
    { label: "User rights", href: "/setup/users/rights" },
    { label: "Sign-in history", href: "/setup/users/sign-ins" },
  ] },
  { title: "Two-factor (2FA)", items: [
    { label: "Two-factor for everyone", href: "/setup/users/two-factor" },
    { label: "My two-factor", href: "/account/security" },
  ] },
  { title: "Backups", items: [
    { label: "Backups and restore", href: "/setup/backups" },
    { label: "Change history", href: "/audit" },
  ] },
  { title: "Help", items: [{ label: "Guide book", href: "/guide" }] },
];
const sideAction = "grid h-9 w-9 shrink-0 place-items-center rounded-full transition-colors duration-200 hover:bg-white/15 focus-visible:outline-white";
/** One white bar that slides to the current link of a list. Until it is measured, the link paints its own background. */
function useSlidingBar(current?: string, shape = "rounded-full") {
  const list = useRef<HTMLElement>(null);
  const [box, setBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const measure = () => {
      const a = list.current?.querySelector<HTMLElement>("[aria-current]");
      setBox(a?.offsetHeight ? { x: a.offsetLeft, y: a.offsetTop, w: a.offsetWidth, h: a.offsetHeight } : null);
    };
    measure();
    const seen = new ResizeObserver(measure); if (list.current) seen.observe(list.current);
    return () => seen.disconnect();
  }, [current]);
  const bar = box && <span aria-hidden className={`ease-smooth absolute left-0 top-0 ${shape} bg-white shadow-lg shadow-black/15 transition-[transform,width,height] duration-400`} style={{ width: box.w, height: box.h, transform: `translate(${box.x}px, ${box.y}px)` }} />;
  return { list, bar };
}

const RESP_ICON: Record<string, IconName> = { GL_SUPER: "journal", AR_MGR: "invoice", AP_MGR: "card", INV_MGR: "box", PAY_MGR: "wallet", FA_MGR: "building", CM_SUPER: "bank", TAX_MGR: "percent", PRJ_MGR: "list", COST_MGR: "pie", GRP_FIN: "sitemap", AUD_MGR: "shield" };

/** Home: the modules this person can use. */
export function ModuleNav({ allowed, current }: { allowed: string[]; current?: string }) {
  // Moves on click, without waiting for the page.
  const [picked, setPicked] = useState(current);
  useEffect(() => setPicked(current), [current]);
  const { list, bar } = useSlidingBar(picked, "rounded-2xl lg:rounded-full");
  return (
    <nav ref={list} aria-label="Modules" className="relative grid grid-cols-4 gap-1 rounded-[24px] bg-[#24477a] p-2 text-white sm:grid-cols-6 lg:gap-y-0 lg:rounded-[28px] lg:p-3 shadow-xl shadow-[#24477a]/25 lg:sticky lg:top-[72px] lg:grid-cols-1">
      {bar}
      {RESPONSIBILITIES.filter((r) => allowed.includes(r.code)).map((r) => {
        const on = r.code === picked;
        return (
          <Link key={r.code} href={`/?resp=${r.code}`} scroll={false} aria-current={on ? "true" : undefined} onClick={() => { setPicked(r.code); rememberResponsibility(r.code); }}
            className={`group relative flex min-w-0 flex-col items-center gap-1.5 rounded-2xl px-1 py-2.5 text-center text-[11.5px] leading-[1.2] lg:flex-row lg:gap-3 lg:rounded-full lg:px-4 lg:py-[clamp(7px,1.35vh,11px)] lg:text-left lg:text-[13.5px] lg:leading-[18px] transition-colors duration-300 focus-visible:outline-white ${on ? `font-semibold text-[#24477a] ${bar ? "" : "bg-white"}` : "hover:bg-white/10"}`}>
            <Icon name={RESP_ICON[r.code] ?? "list"} size={18} className={`ease-smooth shrink-0 transition-transform duration-300 ${on ? "" : "lg:group-hover:translate-x-0.5"} max-lg:size-[22px]`} /><span className="lg:truncate">{r.short}</span>
          </Link>
        );
      })}
    </nav>
  );
}

/** The links, with one white bar that slides to the open page. */
function SideLinks({ groups, activeHref, mfa }: { groups: typeof SIDE_GROUPS; activeHref?: string; mfa: boolean }) {
  const { list, bar } = useSlidingBar(activeHref);
  return (
    <nav ref={list} className="relative min-h-0 flex-1 overflow-y-auto px-3 pb-2 pt-1 [scrollbar-color:rgba(255,255,255,.3)_transparent] [scrollbar-width:thin]" aria-label="Administration and help">
      {bar}
      {groups.map((g) => (
        <div key={g.title} role="group" aria-label={g.title}>
          <div className="px-4 pb-1.5 pt-[clamp(8px,2vh,20px)] text-[11px] font-semibold uppercase leading-none tracking-[0.12em] text-[#a9bfdb]">{g.title}</div>
          {g.items.map((i) => {
            const on = i.href === activeHref;
            return (
              <Link key={i.href} href={i.href} aria-current={on ? "page" : undefined}
                className={`group relative flex items-center gap-3 rounded-full px-4 py-[clamp(5.5px,1.2vh,10px)] text-[13.5px] leading-[18px] transition-colors duration-300 focus-visible:outline-white ${on ? `font-semibold text-[#24477a] ${bar ? "" : "bg-white"}` : "hover:bg-white/10"}`}>
                <Icon name={iconFor(i.href)} size={18} className={`ease-smooth shrink-0 transition-transform duration-300 ${on ? "" : "group-hover:translate-x-0.5"}`} /><span className="min-w-0 flex-1 truncate">{i.label}</span>
                {i.href === "/account/security" && <span className={`rounded-full px-2 text-[11px] font-semibold transition-colors duration-300 ${on ? "bg-[#24477a]/12" : "bg-white/15"}`}>{mfa ? "On" : "Off"}</span>}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

export function SideMenu({ allowed, role, user, onSignOut }: {
  allowed: string[]; role: string; user: { name: string; role: string; mfa: boolean }; onSignOut: () => Promise<void>;
}) {
  const path = usePathname();
  const drawer = useDrawer();
  useEffect(() => setDrawer(false), [path]);
  useEffect(() => {
    if (!drawer) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setDrawer(false); };
    document.addEventListener("keydown", esc); return () => document.removeEventListener("keydown", esc);
  }, [drawer]);
  const home = path === "/";
  const groups = SIDE_GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => canOpen(i.href, allowed, role)) })).filter((g) => g.items.length);
  const activeHref = groups.flatMap((g) => g.items).filter((i) => path === i.href || path.startsWith(i.href + "/")).sort((a, b) => b.href.length - a.href.length)[0]?.href;
  const panel = (
    <aside className="flex h-full w-[256px] flex-col overflow-hidden rounded-[28px] bg-[#24477a] text-white shadow-xl shadow-[#24477a]/25">
      <SideLinks groups={groups} activeHref={activeHref} mfa={user.mfa} />
      <div className="m-2 flex shrink-0 items-center gap-2.5 rounded-full bg-white/10 p-1.5">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white text-[13px] font-semibold text-[#24477a]">{initials(user.name)}</span>
        <span className="min-w-0 flex-1 leading-tight"><span className="block truncate text-[13.5px] font-semibold">{user.name}</span><span className="block truncate text-[12px]">{ROLE_LABEL[user.role] ?? user.role}</span></span>
        <Link href="/account/password" className={sideAction} aria-label="Change password" title="Change password"><Icon name="key" size={18} /></Link>
        <form action={onSignOut}><button className={sideAction} aria-label="Sign out" title="Sign out"><Icon name="logout" size={18} /></button></form>
      </div>
    </aside>
  );
  return (
    <>
      {/* Home shows the modules instead; there the menu is only the drawer. */}
      {!home && <div className="sticky top-16 hidden h-[calc(100vh-4rem)] shrink-0 py-2 pl-2 lg:block">{panel}</div>}
      <div inert={!drawer} className={`fixed inset-0 z-50 transition-[visibility] duration-300 lg:hidden ${drawer ? "visible" : "invisible"}`} role="dialog" aria-modal="true" aria-label="Menu">
        <button className={`absolute inset-0 bg-[#0d1b2e]/50 transition-opacity duration-300 ${drawer ? "opacity-100" : "opacity-0"}`} aria-label="Close menu" onClick={() => setDrawer(false)} />
        <div className={`ease-smooth absolute inset-y-0 left-0 p-2 transition-transform duration-300 ${drawer ? "translate-x-0" : "-translate-x-full"}`}>{panel}</div>
      </div>
    </>
  );
}

/** Fades each new page in. Nothing is remounted, so forms keep what was typed. */
export function PageFade({ children }: { children: ReactNode }) {
  const path = usePathname();
  const box = useRef<HTMLDivElement>(null), last = useRef(path);
  useLayoutEffect(() => {
    if (last.current === path) return;
    last.current = path;
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) box.current?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 250, easing: "ease-out" });
  }, [path]);
  return <div ref={box}>{children}</div>;
}
/** "Back" above every page except Home: returns to the previous screen, or Home if there is none. */
export function BackButton() {
  const path = usePathname();
  const router = useRouter();
  if (path === "/") return null;
  return (
    <button type="button" className="mb-3 inline-flex items-center gap-1 rounded-lg px-2 py-1 -ml-2 text-[13px] text-muted hover:bg-brand-soft hover:text-navy"
      onClick={() => (window.history.length > 1 ? router.back() : router.push("/"))}>
      <Icon name="chevron" size={14} className="rotate-90" />Back
    </button>
  );
}
