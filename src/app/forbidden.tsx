/**
 * Shown in place (HTTP 403) when getCtx() stops a page: either the user still has account setup to
 * finish (temporary password, required two-factor sign-in), or the page is not in any of their
 * responsibilities.
 */
import Link from "next/link";
import { headers } from "next/headers";
import QRCode from "qrcode";
import { getDb } from "@/db/client";
import { getSessionUser, pendingSetup } from "@/lib/session";
import { pendingEnrollment } from "@/domain/security";
import { changePasswordAction, signOut } from "@/app/actions";
import { AuthShell } from "@/components/auth-shell";
import { SubmitForm } from "@/components/client";
import { Field } from "@/components/ui";
import { MfaSetup } from "@/app/(app)/account/security/forms";

function Steps({ mfa, step }: { mfa: boolean; step: "password" | "mfa" }) {
  const items = [["Choose your password", step === "mfa"], ...(mfa ? [["Set up two-factor sign-in", false]] : [])] as [string, boolean][];
  return (
    <ol className="mb-5 flex flex-wrap gap-2 text-[12.5px]">
      {items.map(([l, done], i) => (
        <li key={l} className={`flex items-center gap-2 rounded-full px-3 py-1 ${done ? "bg-good-soft text-good" : "bg-brand-soft text-navy"}`}>
          <span className="grid h-5 w-5 place-items-center rounded-full bg-panel text-[11px] font-semibold">{done ? "✓" : i + 1}</span>{l}
        </li>
      ))}
    </ol>
  );
}

const SignOut = () => (
  <form action={signOut} className="mt-6 border-t border-line pt-4 text-center">
    <button className="text-[14px] text-brand hover:underline">Sign out</button>
  </form>
);

export default async function Forbidden() {
  const user = await getSessionUser();
  const setup = user ? pendingSetup(user) : null;

  if (user && setup === "password") return (
    <AuthShell>
      <Steps mfa={user.mfaRequired} step="password" />
      <h2 className="auth-title">Choose your password</h2>
      <p className="mb-4 mt-1 text-[14px] text-muted">You signed in with a temporary password from your administrator. Choose your own to continue.</p>
      <SubmitForm action={changePasswordAction} submitLabel="Save password" reloadOnSuccess className="space-y-3">
        <Field label="Temporary password"><input name="current" type="password" autoComplete="current-password" required className="input" /></Field>
        <Field label="New password (10+ characters, letters and a number)"><input name="next" type="password" autoComplete="new-password" required className="input" /></Field>
        <Field label="Confirm new password"><input name="confirm" type="password" autoComplete="new-password" required className="input" /></Field>
      </SubmitForm>
      <SignOut />
    </AuthShell>
  );

  if (user && setup === "mfa") {
    const db = await getDb();
    const ctx = { db, companyId: user.companyId, userId: user.id, role: user.role };
    const pending = await pendingEnrollment(ctx);
    const qr = pending ? await QRCode.toString(pending.uri, { type: "svg", margin: 1, errorCorrectionLevel: "M", color: { dark: "#1c2a3a", light: "#ffffff" } }) : null;
    return (
      <AuthShell wide>
        <Steps mfa step="mfa" />
        <h2 className="auth-title">Set up two-factor sign-in</h2>
        <p className="mb-5 mt-1 text-[14px] text-muted">
          Your administrator requires it for your account. After your password you will also enter a 6-digit code from an
          authenticator app on your phone (Google Authenticator, Microsoft Authenticator, 1Password, Authy).
        </p>
        <MfaSetup initial={pending && qr ? { secret: pending.secret, qr } : null} />
        <SignOut />
      </AuthShell>
    );
  }

  const path = (await headers()).get("x-erp-path");
  const board = path?.startsWith("/dashboards");
  return (
    <AuthShell>
      <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-bad-soft text-bad" aria-hidden>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6l8-3z" /><path d="M9.5 9.5l5 5M14.5 9.5l-5 5" /></svg>
      </div>
      <h2 className="auth-title">{board ? "You cannot open the dashboards" : "This function is not in your responsibilities"}</h2>
      {path && <p className="mt-1 font-mono text-[12.5px] text-muted">{path}</p>}
      <p className="mt-3 text-[14px] text-muted">{board ? "Only administrators and accountants can see the financial dashboards." : "Ask an administrator to add the responsibility in Setup → Users if you need it."}</p>
      <Link href="/" className="mt-5 auth-btn">Back to Home</Link>
    </AuthShell>
  );
}
