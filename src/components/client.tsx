"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";
import type { ActionResult } from "@/app/actions";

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
            const r = prompt ? await action(input) : await action();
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

export function UserSwitcher({ users, current, onSwitch }: {
  users: { id: number; name: string; role: string }[]; current: number; onSwitch: (id: number) => Promise<void>;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <select className="select !w-auto !py-1 text-[12.5px]" value={current} disabled={pending}
      onChange={(e) => start(async () => { await onSwitch(Number(e.target.value)); router.refresh(); })}>
      {users.map((u) => <option key={u.id} value={u.id}>{u.name} · {u.role.replace("_", " ")}</option>)}
    </select>
  );
}
