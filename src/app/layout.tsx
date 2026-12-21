import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";
import { getCtx, listUsers } from "@/lib/session";
import { switchUser } from "./actions";
import { UserSwitcher } from "@/components/client";
import { NavLinks } from "@/components/nav";

export const metadata: Metadata = { title: "asani.io ERP — Financials", description: "GL, AR, AP and Pakistan tax compliance" };
export const dynamic = "force-dynamic";

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getCtx();
  const users = await listUsers();
  return (
    <html lang="en">
      <body>
        <div className="flex min-h-screen">
          <aside className="sticky top-0 flex h-screen w-[232px] shrink-0 flex-col border-r border-line bg-panel">
            <Link href="/" className="flex items-center gap-2 px-4 pb-3 pt-4">
              <span className="grid h-7 w-7 place-items-center rounded-md bg-brand text-[13px] font-bold text-white">a</span>
              <span className="leading-tight"><span className="block text-[14px] font-semibold">asani.io ERP</span><span className="block text-[11.5px] text-muted">Financials</span></span>
            </Link>
            <NavLinks />
            <div className="mt-auto border-t border-line px-4 py-3 text-[11.5px] text-muted">
              <div className="truncate font-medium text-ink">{ctx.company.legalName}</div>
              <div>NTN {ctx.company.ntn} · {ctx.company.province.toUpperCase()}</div>
            </div>
          </aside>
          <div className="min-w-0 flex-1">
            <header className="sticky top-0 z-10 flex h-12 items-center justify-end gap-3 border-b border-line bg-paper/90 px-6 backdrop-blur">
              <span className="text-[12px] text-muted">Acting as</span>
              <UserSwitcher users={users.map((u) => ({ id: u.id, name: u.name, role: u.role }))} current={ctx.userId} onSwitch={switchUser} />
            </header>
            <main className="mx-auto max-w-[1280px] px-6 py-6">{children}</main>
          </div>
        </div>
      </body>
    </html>
  );
}
