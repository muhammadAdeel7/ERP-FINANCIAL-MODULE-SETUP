"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { dashboardsFor } from "@/lib/responsibilities";

export function DashboardTabs({ allowed, role }: { allowed: string[]; role: string }) {
  const path = usePathname(), nav = useRef<HTMLElement>(null);
  // Phones show the tabs in one long row: bring the open one into sight.
  useEffect(() => { const on = nav.current?.querySelector<HTMLElement>("[aria-current]"); if (on && nav.current) nav.current.scrollLeft = on.offsetLeft - nav.current.offsetLeft - 24; }, [path]);
  return (
    <nav ref={nav} className="mb-5 flex gap-x-1 overflow-x-auto border-b [scrollbar-width:none] md:flex-wrap md:overflow-visible border-line" aria-label="Dashboards">
      {dashboardsFor(allowed, role).map((d) => {
        const active = path === d.href || path.startsWith("/dashboards/my/") && d.href === "/dashboards/my";
        return <Link key={d.href} href={d.href} aria-current={active ? "page" : undefined}
          className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-[13px] ${active ? "border-brand font-semibold text-navy" : "border-transparent text-muted hover:text-navy"}`}>{d.label}</Link>;
      })}
    </nav>
  );
}
