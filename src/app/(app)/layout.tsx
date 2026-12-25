import Link from "next/link";
import { getCtx } from "@/lib/session";
import { getInbox } from "@/lib/inbox";
import { myNotifications } from "@/domain/notifications";
import { ThemeSwitch } from "@/components/theme-switch";
import { NotificationBell } from "@/components/notification-bell";
import { signOut } from "../actions";
import { Logo } from "@/components/brand";
import { PhoneNav } from "@/components/phone-nav";
import { PhoneTables } from "@/components/phone-tables";
import { BackButton, FunctionSearch, MenuButton, PageFade, SideMenu, TopNav, UserMenu } from "@/components/shell";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getCtx();
  const mfa = !!ctx.user.totpEnabledAt;
  const [inbox, notes] = await Promise.all([getInbox(), myNotifications(ctx)]), waiting = inbox.filter((i) => !i.blocked).length;
  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 h-16 border-b border-line/80 bg-panel/90 backdrop-blur-md supports-[backdrop-filter]:bg-panel/75">
        <div className="flex h-full items-center gap-2 px-4 sm:gap-3 lg:px-6">
          <MenuButton />
          <Link href="/" className="flex shrink-0 items-center gap-3" aria-label="asani.io Financials home">
            <Logo height={34} />
            <span className="hidden h-8 w-px bg-line min-[1180px]:block" />
            <span className="hidden leading-tight min-[1180px]:block">
              <span className="block text-[13.5px] font-semibold text-navy">E-Business</span>
              <span className="block text-[12px] text-muted">Financials</span>
            </span>
          </Link>
          <div className="md:ml-4"><TopNav allowed={ctx.responsibilities} role={ctx.role} waiting={waiting} /></div>
          <div className="ml-auto flex items-center gap-2 sm:gap-3">
            <FunctionSearch allowed={ctx.responsibilities} role={ctx.role} />
            <span className="hidden h-8 w-px bg-line 2xl:block" />
            <span className="hidden text-right leading-tight 2xl:block">
              <span className="block max-w-[220px] truncate text-[12px] font-medium text-ink">{ctx.company.legalName}</span>
              <span className="block text-[11px] text-muted">NTN {ctx.company.ntn} · {ctx.company.province.toUpperCase()}</span>
            </span>
            <ThemeSwitch />
            <NotificationBell initial={notes} />
            <UserMenu name={ctx.user.name} email={ctx.user.email} role={ctx.user.role} company={ctx.company.legalName} mfa={mfa} onSignOut={signOut} />
          </div>
        </div>
      </header>
      <div className="flex">
        <SideMenu allowed={ctx.responsibilities} role={ctx.role}
          user={{ name: ctx.user.name, role: ctx.user.role, mfa }} onSignOut={signOut} />
        <main className="mx-auto w-full min-w-0 max-w-[1320px] flex-1 px-4 pb-24 pt-4 md:py-6 lg:px-8"><BackButton /><PageFade>{children}</PageFade></main>
      </div>
      <PhoneNav allowed={ctx.responsibilities} role={ctx.role} waiting={waiting} />
      <PhoneTables />
    </div>
  );
}
