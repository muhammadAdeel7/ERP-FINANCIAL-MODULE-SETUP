import Link from "next/link";
import { getCtx } from "@/lib/session";
import { dashboard } from "@/domain/dashboard";
import { Card, Money, PageHeader, Stat } from "@/components/ui";

export default async function Overview() {
  const ctx = await getCtx();
  const d = await dashboard(ctx);
  return (
    <>
      <PageHeader title="Overview" subtitle={`${ctx.company.legalName} · current period ${d.period.name}`} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Cash and bank" value={<Money value={d.cash} />} href="/reports/trial-balance" />
        <Stat label="Receivables" value={<Money value={d.ar} />} href="/reports/aging?side=ar" />
        <Stat label="Payables" value={<Money value={d.ap} />} href="/reports/aging?side=ap" />
        <Stat label="Sales tax payable" value={<Money value={d.taxPayable} />} hint="Output, further and net settlement" href="/tax/returns" />
        <Stat label="Awaiting approval" value={d.approvals} hint={`${d.pendingJournals} journals · ${d.pendingPayments} payments`} href="/gl/journals?status=pending_approval" />
      </div>
      <Card className="mt-5" title={`Month-end compliance checklist — ${d.period.name}`}>
        <ol className="divide-y divide-[#eef0ec]">
          {d.checklist.map((c, i) => (
            <li key={i} className="flex items-start gap-3 px-4 py-2.5">
              <span className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full text-[11px] font-bold ${c.ok === null ? "bg-[#eef0ec] text-muted" : c.ok ? "bg-brand-soft text-brand" : "bg-warn-soft text-warn"}`}>
                {c.ok === null ? "–" : c.ok ? "✓" : "!"}
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium">{i + 1}. {c.label}</div>
                <div className="text-[12.5px] text-muted">{c.detail}</div>
              </div>
              {c.href && <Link href={c.href} className="link text-[12.5px]">Open</Link>}
            </li>
          ))}
        </ol>
      </Card>
      <div className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-4">
        {[["/ar/invoices/new", "New sales invoice"], ["/ap/bills/new", "Enter vendor bill"], ["/ap/payments/new", "Pay vendors"], ["/gl/journals/new", "Manual journal"]].map(([href, label]) => (
          <Link key={href} href={href} className="card px-4 py-3 text-[13px] font-medium hover:border-brand">{label} →</Link>
        ))}
      </div>
    </>
  );
}
