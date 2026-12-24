"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";
import type { ActionResult } from "@/app/actions";
import { reach } from "@/lib/reach";

/** Button that runs a server action, optionally asking for a reason/value first, and shows errors. */
export function ActionButton({ action, children, variant = "default", confirm, prompt, promptDefault, redirectTo, disabled }: {
  /** A bound server action; it receives the prompted value when `prompt` is set. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  action: (...args: any[]) => Promise<ActionResult<unknown>>;
  children: ReactNode;
  variant?: "default" | "primary" | "danger";
  confirm?: string;
  prompt?: string;
  promptDefault?: string;
  /** Where to go on success; "{id}" is replaced by the action's result. */
  redirectTo?: string;
  disabled?: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="inline-flex flex-col items-end gap-1">
      <button
        className={`btn ${variant === "primary" ? "btn-primary" : variant === "danger" ? "btn-danger" : ""}`}
        disabled={pending || disabled}
        onClick={() => {
          let input: string | undefined;
          if (prompt) { const v = window.prompt(prompt, promptDefault ?? ""); if (v === null) return; input = v; }
          if (confirm && !window.confirm(confirm)) return;
          setError(null);
          start(async () => {
            const r = prompt ? await reach(action(input)) : await reach(action());
            if (!r.ok) setError(r.error);
            else if (redirectTo) router.push(redirectTo.replace("{id}", String(r.data)));
            else router.refresh();
          });
        }}
      >{pending ? "Working…" : children}</button>
      {error && <span className="max-w-md text-right text-[12px] text-bad">{error}</span>}
    </span>
  );
}

/**
 * A plain form that sends its fields (as strings) to a server action and shows the error or moves on.
 * Use name attributes on inputs; checkboxes send "on" when ticked.
 */
export function SubmitForm({ action, children, submitLabel = "Save", redirectTo, resetOnSuccess, reloadOnSuccess, className = "", footer }: {
  action: (values: Record<string, string>) => Promise<ActionResult<unknown>>;
  children: ReactNode; submitLabel?: string; redirectTo?: string; resetOnSuccess?: boolean;
  /** Full page reload after success (account-setup screens, which Next renders as a 403 boundary). */
  reloadOnSuccess?: boolean; className?: string; footer?: ReactNode;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  return (
    <form className={className} onSubmit={(e) => {
      e.preventDefault();
      const form = e.currentTarget;
      const values = Object.fromEntries([...new FormData(form).entries()].map(([k, v]) => [k, String(v)]));
      setError(null); setDone(false);
      start(async () => {
        const r = await reach(action(values));
        if (!r.ok) { setError(r.error); return; }
        if (reloadOnSuccess) { window.location.reload(); return; }
        if (redirectTo) router.push(redirectTo.replace("{id}", String(r.data)));
        else { if (resetOnSuccess) form.reset(); setDone(true); router.refresh(); }
      });
    }}>
      {children}
      <div className="mt-4 flex items-center justify-end gap-3">
        {error && <span role="alert" className="mr-auto text-[13px] text-bad">{error}</span>}
        {done && !error && <span className="mr-auto text-[13px] text-good">Saved.</span>}
        {footer}
        <button className="btn btn-primary" disabled={pending}>{pending ? "Working…" : submitLabel}</button>
      </div>
    </form>
  );
}
