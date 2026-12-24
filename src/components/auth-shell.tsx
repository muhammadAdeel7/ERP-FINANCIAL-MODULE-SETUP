import { Logo } from "./brand";
import { Icon, type IconName } from "./icons";
import { ThemeSwitch } from "./theme-switch";

const COVERS: [IconName, string][] = [
  ["journal", "Ledger, budgets and month-end close"],
  ["wallet", "Receivables, payables and cash"],
  ["users", "Payroll, stock and fixed assets"],
  ["percent", "Pakistan sales tax and withholding"],
];

/** Frame for every screen outside the app: sign-in, verification, forgotten password, account setup, no access. */
export function AuthShell({ children, wide }: { children: React.ReactNode; wide?: boolean }) {
  return (
    <main className="min-h-screen bg-panel lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <section className="sticky top-2 m-2 mr-0 hidden h-[calc(100vh-1rem)] flex-col justify-between overflow-hidden rounded-[28px] bg-[#24477a] p-[clamp(28px,5vh,56px)] text-white lg:flex">
        {/* The logo's waves as quiet curves, a shade lighter than the panel. */}
        <svg viewBox="0 0 600 260" preserveAspectRatio="none" className="absolute inset-x-0 bottom-0 h-[42%] w-full" aria-hidden>
          <path d="M0 120C110 40 220 60 330 120S520 190 600 90V260H0Z" fill="#fff" opacity=".05" />
          <path d="M0 170C120 90 240 120 350 170S530 225 600 150V260H0Z" fill="#fff" opacity=".05" />
          <path d="M0 215C130 150 260 175 370 215S540 250 600 205V260H0Z" fill="#fff" opacity=".06" />
        </svg>
        <div className="relative">
          <h1 className="max-w-[11ch] text-[clamp(32px,3.4vw,50px)] font-semibold leading-[1.08] tracking-tight">Financial Management System</h1>
          <ul className="mt-[clamp(20px,4.5vh,44px)] space-y-[clamp(10px,2vh,18px)]">
            {COVERS.map(([icon, text]) => (
              <li key={text} className="flex items-center gap-3.5 text-[15px]"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/12"><Icon name={icon} size={18} /></span>{text}</li>
            ))}
          </ul>
        </div>
        <p className="relative flex items-center gap-2 text-[13px] text-[#d3e0ef]"><Icon name="shield" size={16} />Authorised personnel only. Access is logged.</p>
      </section>
      <section className="relative flex min-h-screen flex-col items-center justify-center px-5 py-8">
        <ThemeSwitch className="!absolute right-5 top-5" />
        <div className={`auth-rise w-full ${wide ? "max-w-[560px]" : "max-w-[390px]"}`}>
          <Logo height={56} />
          <p className="mt-2 text-[14px] text-muted lg:hidden">Financial Management System</p>
          <div className="mt-[clamp(20px,4.5vh,40px)]">{children}</div>
          <p className="mt-8 text-[13px] text-muted lg:hidden">Authorised personnel only. Access is logged.</p>
        </div>
      </section>
    </main>
  );
}
