import Link from "next/link";
import type { ReactNode } from "react";
import { formatMoney } from "@/domain/money";

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3 md:mb-5 md:flex-nowrap md:items-end md:gap-4">
      <div className="min-w-0 flex-[1_1_240px] md:flex-initial">
        <h1 className="text-[22px] font-semibold tracking-tight text-navy">{title}</h1>
        {subtitle && <p className="mt-0.5 text-[13px] text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 md:shrink-0 md:flex-nowrap md:items-stretch">{actions}</div>}
    </div>
  );
}

export function Card({ title, children, actions, className = "" }: { title?: ReactNode; children: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <section className={`card ${className}`}>
      {title && (
        <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-line px-4 py-2.5">
          <h2 className="text-[13px] font-semibold text-navy">{title}</h2>
          {actions}
        </header>
      )}
      <div>{children}</div>
    </section>
  );
}

const TONES = {
  neutral: "bg-faint text-soft-ink",
  good: "bg-good-soft text-good",
  warn: "bg-warn-soft text-warn",
  bad: "bg-bad-soft text-bad",
  info: "bg-brand-soft text-navy",
} as const;
export type Tone = keyof typeof TONES;

export function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: Tone }) {
  return <span className={`inline-flex items-center whitespace-nowrap rounded px-1.5 py-0.5 text-[11.5px] font-medium ${TONES[tone]}`}>{children}</span>;
}

const STATUS_TONE: Record<string, Tone> = {
  posted: "good", accepted: "good", open: "good", approved: "info", pending_approval: "warn", pending: "warn", in_preparation: "warn",
  draft: "neutral", submitted: "info", validated: "info", rejected: "bad", cancelled: "bad", reversed: "neutral", closed: "neutral",
  filed: "info", locked: "neutral", not_required: "neutral", active: "good", inactive: "bad", unknown: "warn", paid: "good", completed: "neutral", terminated: "neutral",
};
export function Status({ value }: { value: string }) {
  return <Badge tone={STATUS_TONE[value] ?? "neutral"}>{value.replace(/_/g, " ")}</Badge>;
}

export function Money({ value, blankZero }: { value: string | number | null | undefined; blankZero?: boolean }) {
  return <>{formatMoney(value ?? 0, { blankZero })}</>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="px-4 py-10 text-center text-[13px] text-muted">{children}</div>;
}

export function Stat({ label, value, hint, href }: { label: string; value: ReactNode; hint?: ReactNode; href?: string }) {
  const body = (
    <div className="card px-4 py-3">
      <div className="text-[12px] text-muted">{label}</div>
      <div className="num mt-1 text-left text-[20px] font-semibold">{value}</div>
      {hint && <div className="mt-0.5 text-[12px] text-muted">{hint}</div>}
    </div>
  );
  return href ? <Link href={href} className="block hover:opacity-90">{body}</Link> : body;
}

export function Field({ label, children, className = "" }: { label: string; children: ReactNode; className?: string }) {
  return <label className={`block ${className}`}><span className="label">{label}</span>{children}</label>;
}

export function Notice({ tone = "warn", children }: { tone?: Tone; children: ReactNode }) {
  return <div className={`rounded-md px-3 py-2 text-[13px] ${TONES[tone]}`}>{children}</div>;
}

export const fmtDate = (d: string | Date | null | undefined) => {
  if (!d) return "";
  const s = typeof d === "string" ? d : d.toISOString();
  const [y, m, day] = s.slice(0, 10).split("-");
  return `${day} ${["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][Number(m) - 1]} ${y}`;
};

/** A full-width table row for empty lists: says what is missing, in one line. */
export function EmptyRow({ cols, children }: { cols: number; children: ReactNode }) {
  return <tr><td colSpan={cols} className="!py-6 text-center text-[13px] text-muted">{children}</td></tr>;
}

