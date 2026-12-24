import { redirect } from "next/navigation";
import { AuthShell } from "@/components/auth-shell";
import { getSessionUser } from "@/lib/session";
import { SignInForm } from "./form";

export const metadata = { title: "Sign in · asani.io Financials" };

export default async function SignIn({ searchParams }: { searchParams: Promise<{ next?: string; expired?: string; restored?: string }> }) {
  if (await getSessionUser()) redirect("/");
  const { next = "/", expired, restored } = await searchParams;
  return (
    <AuthShell>
      {restored && <div role="status" className="mb-5 rounded-2xl bg-brand-soft px-4 py-3 text-[14px] text-navy">The backup was restored and everyone was signed out. Sign in again.</div>}
      {expired && <div role="status" className="mb-5 rounded-2xl bg-brand-soft px-4 py-3 text-[14px] text-navy">Your verification step ended. Sign in again.</div>}
      <h2 className="auth-title">Sign in</h2>
      <p className="mb-5 mt-1 text-[14px] text-muted">Use your work email and password.</p>
      <SignInForm next={next} />
    </AuthShell>
  );
}

