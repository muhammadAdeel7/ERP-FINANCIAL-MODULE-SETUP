import { getCtx } from "@/lib/session";
import { fiscalContext } from "@/domain/analytics";
import { fmtDate } from "@/components/ui";
import { DashboardTabs } from "./tabs";

export default async function DashboardsLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getCtx();
  const fc = await fiscalContext(ctx);
  return (
    <>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight text-navy">Financial dashboards</h1>
          <p className="mt-0.5 text-[13px] text-muted">{ctx.company.legalName} · {fc.fy.code} ({fmtDate(fc.fy.startDate)} – {fmtDate(fc.fy.endDate)}) · figures to {fmtDate(fc.period.endDate)}, from posted entries only</p>
        </div>
      </div>
      <DashboardTabs allowed={ctx.responsibilities} role={ctx.role} />
      {children}
    </>
  );
}
