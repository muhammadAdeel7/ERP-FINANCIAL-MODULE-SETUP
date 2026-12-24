"use client";
import Link from "next/link";
import { useActionState, useState } from "react";
import { Icon } from "@/components/icons";
import { signIn, type SignInState } from "./actions";

export function SignInForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState<SignInState, FormData>(signIn, {});
  const [show, setShow] = useState(false);
  return (
    <form action={action} className="space-y-4">
      {state.error && <div role="alert" className="auth-rise rounded-2xl bg-bad-soft px-4 py-3 text-[14px] text-bad">{state.error}</div>}
      <input type="hidden" name="next" value={next} />
      <div>
        <label htmlFor="email" className="auth-label">Work email</label>
        <div className="relative">
          <Icon name="mail" size={18} className="auth-icon" />
          <input id="email" name="email" type="email" autoComplete="username" required defaultValue={state.email} className="auth-input pl-11" />
        </div>
      </div>
      <div>
        <div className="flex items-baseline justify-between">
          <label htmlFor="password" className="auth-label">Password</label>
          <Link href="/forgot-password" className="text-[13.5px] text-brand hover:underline">Forgot password?</Link>
        </div>
        <div className="relative">
          <Icon name="lock" size={18} className="auth-icon" />
          <input id="password" name="password" type={show ? "text" : "password"} autoComplete="current-password" required className="auth-input pl-11 pr-12" />
          <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? "Hide password" : "Show password"} title={show ? "Hide password" : "Show password"}
            className="absolute right-1.5 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full text-muted transition-colors duration-200 hover:bg-brand-soft hover:text-navy">
            <Icon name={show ? "eyeOff" : "eye"} size={18} />
          </button>
        </div>
      </div>
      <button disabled={pending} className="auth-btn mt-2">{pending ? "Signing in…" : "Sign in"}</button>
    </form>
  );
}
