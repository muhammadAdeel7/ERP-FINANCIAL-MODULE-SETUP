import { redirect } from "next/navigation";
import Link from "next/link";
import { AuthShell } from "@/components/auth-shell";
import { getLoginChallenge } from "@/lib/session";
import { VerifyForm } from "./form";

export const metadata = { title: "Two-step verification · asani.io Financials" };

export default async function Verify({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const challenge = await getLoginChallenge();
  if (!challenge) redirect("/login?expired=1");
  const { next = "/" } = await searchParams;
  return (
    <AuthShell>
      <h2 className="auth-title mb-1">Two-step verification</h2>
      <p className="mb-5 text-[14px] text-muted">Enter the 6-digit code from the authenticator app for <b className="text-ink">{challenge.user.email}</b>.</p>
      <VerifyForm next={next} />
      <Link href="/login" className="mt-6 inline-block text-[14px] text-brand hover:underline">Sign in as someone else</Link>
    </AuthShell>
  );
}
