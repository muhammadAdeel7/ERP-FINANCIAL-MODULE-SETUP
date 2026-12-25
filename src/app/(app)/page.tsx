import Link from "next/link";
import { getCtx, preferredResponsibility } from "@/lib/session";
import { dashboard } from "@/domain/dashboard";
import { RESPONSIBILITIES, canOpen, dashboardsFor, menuFor } from "@/lib/responsibilities";
import { Icon, iconFor } from "@/components/icons";
import { ModuleNav, RespLink, RememberResponsibility } from "@/components/shell";
import { fmtDate } from "@/components/ui";

const pill = "flex items-center gap-2 rounded-full border border-line bg-panel px-3.5 py-1.5 text-[13px] text-ink transition-colors duration-200 hover:border-edge hover:bg-brand-soft hover:text-navy";

export default async function Home({ searchParams }: { searchParams: Promise<{ resp?: string }> }) {
  const ctx = await getCtx();
  const sp = await searchParams;
  const mine = RESPONSIBILITIES.filter((r) => ctx.responsibilities.includes(r.code));
  const preferred = sp.resp ?? (await preferredResponsibility());
  const chosen = mine.find((r) => r.code === preferred) ?? mine[0];
  const current = chosen && menuFor(chosen, ctx.role);
  const d = await dashboard(ctx);

  const quick = current ? current.groups.flatMap((g) => g.items).filter((i) => iconFor(i.href) === "plus").slice(0, 3) : [];
  const setup = current ? [...new Map(current.setup.flatMap((g) => g.items).map((i) => [i.href, i])).values()] : [];
  const steps = d.checklist.filter((c) => c.ok !== null), done = steps.filter((c) => c.ok).length;

  return (
    <>
      <div className="mb-4 flex items-center justify-between gap-3 md:flex-wrap md:items-end">
        <div className="min-w-0">
          <h1 className="text-[22px] md:text-[26px] font-semibold leading-tight tracking-tight text-navy">Welcome, {ctx.user.name.split(" ")[0]}</h1>
          <p className="mt-1 text-[13px] text-muted"><span className="max-md:hidden">{ctx.company.legalName} · current period </span>{d.period.name}
            <span className="md:hidden"> · {ctx.company.legalName}</span>{ctx.user.lastLoginAt && <span className="max-md:hidden"> · signed in {fmtDate(ctx.user.lastLoginAt)}</span>}</p>
        </div>
        {/* Phones have Dashboards in the bottom bar. */}
        <div className="flex shrink-0 flex-wrap gap-2">
          <Link href="/alerts" className={pill}><Icon name="bell" size={16} className="text-brand" />Alerts</Link>
          {dashboardsFor(ctx.responsibilities, ctx.role).slice(0, 3).map((x) => <Link key={x.href} href={x.href} className={`${pill} max-md:!hidden`}><Icon name="chart" size={16} className="text-brand" />{x.label}</Link>)}
        </div>
      </div>

      {current && <RememberResponsibility code={current.code} />}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[232px_minmax(0,1fr)]">
        <ModuleNav allowed={ctx.responsibilities} current={current?.code} />
        <div className="min-w-0 space-y-4">
          {current && (
            <section key={current.code} className="auth-rise overflow-hidden rounded-[28px] border border-line bg-panel">
              <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-5 md:px-6">
                <h2 className="text-[20px] font-semibold tracking-tight text-navy">{current.short}</h2>
                <div className="flex flex-wrap gap-2">
                  {quick.map((i) => (
                    <RespLink key={i.href} resp={current.code} href={i.href} className="flex items-center gap-2 rounded-full bg-[#24477a] px-4 py-2 text-[13px] font-semibold text-white transition-colors duration-200 hover:bg-[#1b3966]"><Icon name="plus" size={16} />{i.label}</RespLink>
                  ))}
                </div>
              </div>
              <div className="columns-2 gap-x-1 px-2 pb-3 pt-4 md:columns-[240px] md:gap-x-4 md:px-3">
                {current.groups.map((g) => (
                  <div key={g.title} className="mb-4 break-inside-avoid">
                    <h3 className="px-3 pb-1 text-[12px] font-semibold text-muted">{g.title}</h3>
                    <ul>
                      {g.items.map((i) => (
                        <li key={i.href}><RespLink resp={current.code} href={i.href} className="group flex items-center gap-3 rounded-2xl px-3 py-2 text-[13.5px] leading-snug text-ink md:rounded-full md:py-1.5 transition-colors duration-200 hover:bg-brand-soft hover:text-navy">
                          <Icon name={iconFor(i.href)} size={17} className="shrink-0 text-brand" /><span className="min-w-0 md:truncate">{i.label}</span></RespLink></li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
              {setup.length > 0 && (
                <div className="border-t border-line bg-tint px-5 py-4 md:px-6">
                  <h3 className="mb-2.5 flex items-center gap-2 text-[13px] font-semibold text-navy"><Icon name="gear" size={16} />Setup and help</h3>
                  <div className="flex flex-wrap gap-2">
                    {setup.map((i) => <RespLink key={i.href} resp={current.code} href={i.href} className={pill}><Icon name={iconFor(i.href)} size={15} className="text-brand" />{i.label}</RespLink>)}
                  </div>
                </div>
              )}
            </section>
          )}

          <section className="overflow-hidden rounded-[28px] border border-line bg-panel">
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 pb-3 pt-5 md:px-6">
              <h2 className="text-[16px] font-semibold text-navy">Month-end close, {d.period.name}</h2>
              <div className="flex items-center gap-3 text-[13px] text-muted">
                <span className="h-2 w-32 overflow-hidden rounded-full bg-brand-soft" aria-hidden><span className="block h-full rounded-full bg-good" style={{ width: `${steps.length ? (done / steps.length) * 100 : 0}%` }} /></span>
                {done} of {steps.length} ready
              </div>
            </div>
            <ol className="px-3 pb-3">
              {d.checklist.map((c, i) => (
                <li key={i} className="flex items-start gap-3 rounded-2xl px-3 py-2.5 transition-colors duration-200 hover:bg-paper">
                  <span className={`mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full text-[12px] font-semibold ${c.ok === null ? "bg-faint text-muted" : c.ok ? "bg-good-soft text-good" : "bg-warn-soft text-warn"}`}>
                    {c.ok === null ? "–" : c.ok ? "✓" : "!"}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-[13.5px] font-medium">{c.label}</div>
                    <div className="text-[12.5px] text-muted">{c.detail}</div>
                  </div>
                  {c.href && canOpen(c.href.split("?")[0], ctx.responsibilities, ctx.role) && <Link href={c.href} className="rounded-full px-3 py-1 text-[13px] font-medium text-brand transition-colors duration-200 hover:bg-brand-soft" aria-label={`Open: ${c.label}`}>Open</Link>}
                </li>
              ))}
            </ol>
          </section>
        </div>
      </div>
    </>
  );
}
