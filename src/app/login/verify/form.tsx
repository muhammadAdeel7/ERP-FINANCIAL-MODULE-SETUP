"use client";
import { useActionState, useState } from "react";
import { verifyCode, type VerifyState } from "../actions";

export function VerifyForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState<VerifyState, FormData>(verifyCode, {});
  const [recovery, setRecovery] = useState(false);
  return (
    <form action={action} className="space-y-5">
      {state.error && <div role="alert" className="auth-rise rounded-2xl bg-bad-soft px-4 py-3 text-[14px] text-bad">{state.error}</div>}
      <input type="hidden" name="next" value={next} />
      <label className="block">
        <span className="auth-label">{recovery ? "Recovery code" : "Authentication code"}</span>
        {recovery
          ? <input key="r" name="code" autoComplete="off" required placeholder="XXXXX-XXXXX" autoFocus
              className="auth-input px-4 font-mono tracking-wider uppercase" />
          : <input key="t" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" maxLength={7} required placeholder="123 456" autoFocus
              className="auth-input px-4 text-center font-mono text-[22px] tracking-[0.4em]" />}
      </label>
      <button disabled={pending} className="auth-btn">
        {pending ? "Checking…" : "Verify and sign in"}
      </button>
      <button type="button" onClick={() => setRecovery((r) => !r)} className="text-[14px] text-brand hover:underline">
        {recovery ? "Use a code from the authenticator app" : "Lost your phone? Use a recovery code"}
      </button>
    </form>
  );
}
