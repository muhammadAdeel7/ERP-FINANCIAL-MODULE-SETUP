/** Line icons (24×24, 1.75 stroke), drawn in currentColor. */
import type { ReactNode, SVGProps } from "react";

const P: Record<string, ReactNode> = {
  home: <><path d="M3 10.5 12 3l9 7.5" /><path d="M5 9.5V21h14V9.5" /><path d="M10 21v-6h4v6" /></>,
  navigator: <><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></>,
  chart: <><path d="M4 20V10" /><path d="M10 20V4" /><path d="M16 20v-7" /><path d="M22 20H2" /></>,
  trend: <><path d="m3 17 6-6 4 4 8-8" /><path d="M15 7h6v6" /></>,
  pie: <><path d="M21 12A9 9 0 1 1 12 3v9z" /><path d="M15 3.5A9 9 0 0 1 20.5 9H15z" /></>,
  journal: <><path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z" /><path d="M5 17a3 3 0 0 1 3-3h11" /><path d="M9 8h6" /></>,
  plus: <><circle cx="12" cy="12" r="9" /><path d="M12 8v8M8 12h8" /></>,
  check: <><path d="M20 6 9 17l-5-5" /></>,
  search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></>,
  calendar: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></>,
  report: <><path d="M6 2h9l5 5v15H6z" /><path d="M14 2v6h6" /><path d="M9 13h6M9 17h6" /></>,
  scale: <><path d="M12 3v18M5 21h14" /><path d="M5 7h14" /><path d="m5 7-3 6a3 3 0 0 0 6 0zM19 7l-3 6a3 3 0 0 0 6 0z" /></>,
  invoice: <><path d="M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2z" /><path d="M9 8h6M9 12h6" /></>,
  receipt: <><rect x="2" y="6" width="20" height="12" rx="2" /><circle cx="12" cy="12" r="2.5" /><path d="M6 12h.01M18 12h.01" /></>,
  card: <><rect x="2" y="5" width="20" height="14" rx="2" /><path d="M2 10h20M6 15h4" /></>,
  users: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0" /><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6.5 6.5 0 0 1 3.5 6" /></>,
  user: <><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></>,
  box: <><path d="M21 8 12 3 3 8v8l9 5 9-5z" /><path d="m3 8 9 5 9-5M12 13v8" /></>,
  refresh: <><path d="M20 11a8 8 0 0 0-14.9-4M4 4v4h4" /><path d="M4 13a8 8 0 0 0 14.9 4M20 20v-4h-4" /></>,
  bank: <><path d="M3 10 12 4l9 6" /><path d="M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 21h18" /></>,
  swap: <><path d="M4 8h14l-3-3M20 16H6l3 3" /></>,
  wallet: <><path d="M4 7h15a1 1 0 0 1 1 1v11H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h12v3" /><circle cx="16" cy="13.5" r="1.2" /></>,
  percent: <><path d="M19 5 5 19" /><circle cx="7" cy="7" r="2.5" /><circle cx="17" cy="17" r="2.5" /></>,
  building: <><path d="M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16M16 9h2a2 2 0 0 1 2 2v10M2 21h20" /><path d="M8 7h4M8 11h4M8 15h4" /></>,
  sitemap: <><rect x="9" y="3" width="6" height="5" rx="1" /><rect x="2" y="16" width="6" height="5" rx="1" /><rect x="16" y="16" width="6" height="5" rx="1" /><path d="M12 8v4M5 16v-4h14v4" /></>,
  pin: <><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z" /><circle cx="12" cy="9.5" r="2.5" /></>,
  tag: <><path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9z" /><circle cx="7.5" cy="7.5" r="1.5" /></>,
  list: <><path d="M9 6h12M9 12h12M9 18h12" /><path d="M4 6h.01M4 12h.01M4 18h.01" /></>,
  audit: <><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M3 9h18M9 21V9" /></>,
  shield: <><path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z" /></>,
  mail: <><rect x="3" y="5" width="18" height="14" rx="3" /><path d="m4 7.5 8 6 8-6" /></>,
  lock: <><rect x="5" y="11" width="14" height="10" rx="3" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>,
  eye: <><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="3" /></>,
  eyeOff: <><path d="M10 5.7a9 9 0 0 1 2-.2c6 0 9.5 6.500 9.500 6.500a17 17 0 0 1-2.700 3.500M6.200 7.300A16 16 0 0 0 2.500 12S6 18.500 12 18.500a9 9 0 0 0 4.300-1.100" /><path d="M9.900 9.900a3 3 0 0 0 4.200 4.200M4 4l16 16" /></>,
  database: <><ellipse cx="12" cy="5.5" rx="8" ry="3" /><path d="M4 5.5v13c0 1.7 3.6 3 8 3s8-1.3 8-3v-13" /><path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" /></>,
  key: <><circle cx="8" cy="15" r="4" /><path d="m11 12 9-9M17 6l3 3M15 8l2 2" /></>,
  logout: <><path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4" /><path d="M10 16l-4-4 4-4M6 12h10" /></>,
  gear: <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></>,
  layers: <><path d="m12 3 9 5-9 5-9-5z" /><path d="m3 13 9 5 9-5" /></>,
  bell: <><path d="M6 8a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8" /><path d="M10 20a2 2 0 0 0 4 0" /></>,
  chevron: <><path d="m6 9 6 6 6-6" /></>,
  menu: <><path d="M3 6h18M3 12h18M3 18h18" /></>,
  close: <><path d="M6 6l12 12M18 6 6 18" /></>,
};

export type IconName = keyof typeof P;

export function Icon({ name, size = 18, ...rest }: { name: IconName; size?: number } & SVGProps<SVGSVGElement>) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden {...rest}>{P[name]}</svg>
  );
}

/** Icon for a menu function, by its address. */
export function iconFor(href: string): IconName {
  const h = href.split("?")[0];
  const rules: [string, IconName][] = [
    ["/gl/journals/new", "plus"], ["/gl/journals/import", "layers"], ["/gl/schedules", "calendar"], ["/gl/budgets", "chart"], ["/gl/close", "check"], ["/gl/reconciliations", "scale"], ["/gl/year-end", "calendar"], ["/reports/cash-flow", "wallet"], ["/reports/equity", "report"], ["/reports/registers", "list"], ["/reports/segments", "sitemap"], ["/reports/ratios", "percent"],
    ["/ar/collections/ecl", "percent"], ["/ar/collections", "users"], ["/ap/orders/new", "plus"], ["/ap/orders", "box"], ["/ap/expenses", "receipt"], ["/ap/payments/batch", "layers"], ["/cm/forecast", "chart"], ["/cm/rates", "swap"], ["/alerts", "bell"], ["/gl/journals", href.includes("pending") ? "check" : "journal"], ["/gl/accounts", "list"],
    ["/gl/periods", "calendar"], ["/gl/recurring", "refresh"], ["/audit", "audit"], ["/reports/trial-balance", "scale"], ["/reports/financials", "report"],
    ["/reports/aging", "calendar"], ["/ar/invoices/new", "plus"], ["/ar/invoices", "invoice"], ["/ar/receipts/new", "plus"],
    ["/ar/receipts", "receipt"], ["/ap/bills/new", "plus"], ["/ap/bills", "invoice"], ["/ap/payments/new", "plus"],
    ["/ap/payments", "card"], ["/parties/new", "plus"], ["/parties", "users"], ["/items", "tag"], ["/inv/entries/new", "plus"], ["/inv/entries", "swap"], ["/inv/reports", "chart"], ["/inv", "box"], ["/pay/employees/new", "plus"], ["/pay/employees", "users"], ["/pay/runs", "wallet"], ["/pay/items", "tag"], ["/pay/rates", "percent"], ["/pay/reports", "report"], ["/fa/assets/new", "plus"],
    ["/fa/assets", "box"], ["/fa/additions", "layers"], ["/fa/depreciation", "refresh"], ["/fa/register", "report"],
    ["/fa/categories", "tag"], ["/cm/statements/new", "plus"], ["/cm/statements", "bank"], ["/cm/transfers", "swap"],
    ["/cm/position", "wallet"], ["/cm/banks", "bank"], ["/tax/returns", "percent"], ["/tax/withholding", "report"],
    ["/tax/codes", "percent"], ["/setup/company", "building"], ["/setup/departments", "sitemap"], ["/setup/locations", "pin"],
    ["/setup/users/new", "plus"], ["/setup/users/rights", "key"], ["/setup/users/two-factor", "shield"], ["/setup/users/sign-ins", "calendar"], ["/setup/users", "users"], ["/setup/upload", "layers"], ["/setup/backups", "database"], ["/account/security", "user"], ["/approvals", "check"], ["/guide", "journal"], ["/documents", "invoice"], ["/dashboards", "chart"],
  ];
  return rules.find(([p]) => h === p || h.startsWith(p + "/"))?.[1] ?? "list";
}
