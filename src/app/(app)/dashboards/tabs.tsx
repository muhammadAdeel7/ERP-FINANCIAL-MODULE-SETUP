"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { dashboardsFor } from "@/lib/responsibilities";

export function DashboardTabs({ allowed }: { allowed: string[] }) {
  const path = usePathname();
  return (
    <nav className="mb-5 flex gap-x-1 overflow-x-auto border-b [scrollbar-width:none] md:flex-wrap md:overflow-visible border-line" aria-label="Dashboards">
      {dashboardsFor(allowed).map((d) => {
        const active = path === d.href;
        return <Link key={d.href} href={d.href} aria-current={active ? "page" : undefined}
          className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-[13px] ${active ? "border-brand font-semibold text-navy" : "border-transparent text-muted hover:text-navy"}`}>{d.label}</Link>;
      })}
    </nav>
  );
}
