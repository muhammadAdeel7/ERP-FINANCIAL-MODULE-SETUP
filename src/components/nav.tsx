"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

const NAV: { section: string; items: [string, string][] }[] = [
  { section: "", items: [["/", "Overview"]] },
  { section: "General ledger", items: [["/gl/journals", "Journals"], ["/gl/accounts", "Chart of accounts"], ["/gl/periods", "Periods"]] },
  { section: "Receivables", items: [["/ar/invoices", "Invoices & notes"], ["/ar/receipts", "Receipts"], ["/parties?type=customer", "Customers"]] },
  { section: "Payables", items: [["/ap/bills", "Bills"], ["/ap/payments", "Payments"], ["/parties?type=vendor", "Vendors"]] },
  { section: "Tax & compliance", items: [["/tax/returns", "Monthly returns"], ["/tax/withholding", "Withholding register"], ["/tax/codes", "Tax codes & rates"]] },
  { section: "Reports", items: [["/reports/trial-balance", "Trial balance"], ["/reports/financials", "Financial statements"], ["/reports/aging", "Aging"]] },
  { section: "Control", items: [["/items", "Items"], ["/audit", "Audit log"]] },
];

export function NavLinks() {
  const path = usePathname();
  return (
    <nav className="flex-1 overflow-y-auto px-2 pb-4">
      {NAV.map((g) => (
        <div key={g.section} className="mt-3 first:mt-1">
          {g.section && <div className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-muted">{g.section}</div>}
          {g.items.map(([href, label]) => {
            const base = href.split("?")[0];
            const active = base === "/" ? path === "/" : path.startsWith(base);
            return (
              <Link key={href} href={href}
                className={`block rounded-md px-2 py-1.5 text-[13px] ${active ? "bg-brand-soft font-medium text-brand" : "text-ink hover:bg-paper"}`}>
                {label}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
