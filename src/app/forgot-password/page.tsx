import Link from "next/link";
import { AuthShell } from "@/components/auth-shell";

export const metadata = { title: "Forgot password · asani.io Financials" };

export default function ForgotPassword() {
  return (
    <AuthShell>
      <h2 className="auth-title">Reset your password</h2>
      <p className="mt-3 text-[15px] leading-relaxed text-ink">
        For security, passwords are reset by your system administrator. Ask them to open
        <b> Setup → Users and responsibilities</b> and set a temporary password for your account. You can change it after you sign in.
      </p>
      <Link href="/login" className="mt-6 inline-block text-[15px] text-brand hover:underline">Back to sign in</Link>
    </AuthShell>
  );
}
