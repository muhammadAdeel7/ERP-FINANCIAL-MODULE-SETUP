import type { ReactNode } from "react";
import { asc, eq } from "drizzle-orm";
import { fiscalYears } from "@/db/schema";
import type { Ctx } from "@/domain/core/context";
import { isDate } from "@/domain/core/dates";
import { today } from "@/lib/lookups";
import { Field } from "./ui";

/** Dates for a report: what was asked for, else the current fiscal year up to today. */
export async function reportDates(ctx: Ctx, sp: { from?: string; to?: string }) {
  const now = today(), years = await ctx.db.select().from(fiscalYears).where(eq(fiscalYears.companyId, ctx.companyId)).orderBy(asc(fiscalYears.startDate)), fy = years.find((y) => y.startDate <= now && y.endDate >= now) ?? years.at(-1);
  const to = isDate(sp.to) ? sp.to! : fy && now > fy.endDate ? fy.endDate : now, from = isDate(sp.from) ? sp.from! : fy?.startDate ?? to;
  return from <= to ? { from, to } : { from: to, to: from };
}
export function DateRange({ from, to, children }: { from: string; to: string; children?: ReactNode }) {
  return <form className="mb-4 flex flex-wrap items-end gap-2">{children}<Field label="From"><input type="date" name="from" className="input" defaultValue={from} /></Field><Field label="To"><input type="date" name="to" className="input" defaultValue={to} /></Field><button className="btn">Run</button></form>;
}
