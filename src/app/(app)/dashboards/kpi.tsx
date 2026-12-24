import Link from "next/link";
import type { ReactNode } from "react";
import { formatMoney } from "@/domain/money";

/** Large amounts in a tile read as "Rs 15.62M" so they always fit; the exact figure is in the tooltip. */
export function compactMoney(v: string) {
  const n = Number(v), a = Math.abs(n);
  if (a < 100_000) return `Rs ${formatMoney(v)}`;
  const [d, u] = a >= 1e9 ? [1e9, "B"] : a >= 1e6 ? [1e6, "M"] : [1e3, "K"];
  return `${n < 0 ? "−" : ""}Rs ${(a / d).toLocaleString("en-PK", { maximumFractionDigits: 2 })}${u}`;
}

export function Kpi({ label, value, hint, href, money = true, tone }: { label: string; value: string | null; hint?: ReactNode; href?: string; money?: boolean; tone?: "good" | "bad" }) {
  const body = (
    <div className="card h-full min-w-0 px-4 py-3">
      <div className="text-[12px] font-medium text-muted">{label}</div>
      <div title={value !== null && money ? `Rs ${formatMoney(value)}` : undefined}
        className={`mt-1 truncate text-[21px] font-semibold tabular-nums ${tone === "bad" ? "text-bad" : "text-navy"}`}>{value === null ? "—" : money ? compactMoney(value) : value}</div>
      {hint && <div className="mt-0.5 text-[12px] text-muted">{hint}</div>}
    </div>
  );
  return href ? <Link href={href} className="block hover:opacity-90">{body}</Link> : body;
}

export function Panel({ title, subtitle, children, className = "" }: { title: string; subtitle?: string; children: ReactNode; className?: string }) {
  return (
    <section className={`card p-4 ${className}`}>
      <h2 className="text-[14px] font-semibold text-navy">{title}</h2>
      {subtitle && <p className="mb-2 text-[12px] text-muted">{subtitle}</p>}
      <div className={subtitle ? "" : "mt-2"}>{children}</div>
    </section>
  );
}

export const shortMonth = (name: string) => name.split(" ")[0];
