"use client";
import { usePathname, useRouter } from "next/navigation";
import { useTransition } from "react";
import { PERIODS } from "@/lib/board-fields";

export type Segments = Record<"departmentId" | "locationId" | "projectId", { id: number; name: string }[]>;
const ALL = { departmentId: "All departments", locationId: "All locations", projectId: "All projects" } as const;

/** Look at the same dashboard for other dates or one part of the company. The choice is kept in the address, so it can be bookmarked. */
export function FilterBar({ value, usual, segments }: { value: Record<string, string>; usual: Record<string, string>; segments: Segments }) {
  const router = useRouter(), path = usePathname(), [pending, start] = useTransition();
  const go = (v: Record<string, string>) => { const q = new URLSearchParams(Object.entries(v).filter(([k, x]) => x !== usual[k])); start(() => router.replace(q.size ? `${path}?${q}` : path, { scroll: false })); };
  const pick = (k: string, label: string, options: [string, string][]) => <select key={k} aria-label={label} value={value[k]} onChange={(e) => go({ ...value, [k]: e.target.value })} className="select !h-9 md:!w-auto md:max-w-[190px] max-md:!w-[calc(50%-4px)]">{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>;
  return (
    <div className={`flex flex-wrap items-center gap-2 transition-opacity duration-200 ${pending ? "opacity-60" : ""}`} aria-busy={pending}>
      {pick("period", "Dates", Object.entries(PERIODS))}
      {(Object.keys(ALL) as (keyof typeof ALL)[]).filter((k) => segments[k].length).map((k) => pick(k, ALL[k], [["all", ALL[k]], ...segments[k].map((s): [string, string] => [String(s.id), s.name])]))}
      {Object.keys(value).some((k) => value[k] !== usual[k]) && <button type="button" className="link text-[13px]" onClick={() => go(usual)}>Reset</button>}
    </div>
  );
}
