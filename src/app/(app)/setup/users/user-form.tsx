"use client";
import { useState } from "react";
import { saveUserAction } from "@/app/actions";
import { SubmitForm } from "@/components/client";
import { Icon } from "@/components/icons";
import { DEFAULT_RESPONSIBILITIES, RESPONSIBILITIES } from "@/lib/responsibilities";
import { ROLES } from "@/lib/roles";


/** A random temporary password that meets the policy (letters and digits, 14 characters). */
function tempPassword() {
  const a = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz", d = "23456789";
  const pick = (s: string) => s[crypto.getRandomValues(new Uint32Array(1))[0] % s.length];
  const chars = [pick(d), pick(d), ...Array.from({ length: 12 }, () => pick(a + d))];
  for (let i = chars.length - 1; i > 0; i--) { const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1); [chars[i], chars[j]] = [chars[j], chars[i]]; }
  return chars.join("");
}

export type EditableUser = { id: number; name: string; email: string; role: string; isActive: boolean; mfaRequired: boolean; responsibilities: string[] };

export function UserForm({ user, self }: { user?: EditableUser; self?: boolean }) {
  const [role, setRole] = useState(user?.role ?? "accountant");
  const [resps, setResps] = useState<string[]>(user?.responsibilities ?? DEFAULT_RESPONSIBILITIES.accountant);
  const [touched, setTouched] = useState(!!user);
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const toggle = (c: string) => { setTouched(true); setResps((r) => r.includes(c) ? r.filter((x) => x !== c) : [...r, c]); };
  return (
    <SubmitForm action={saveUserAction} redirectTo={user ? undefined : "/setup/users/{id}?created=1"} submitLabel={user ? "Save changes" : "Create user"} className="space-y-6 p-5">
      {user && <input type="hidden" name="id" value={user.id} />}
      <section>
        <h3 className="mb-3 text-[13px] font-semibold uppercase tracking-wide text-navy">Identity</h3>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <label className="block"><span className="label">Full name</span><input name="name" required defaultValue={user?.name} className="input" autoComplete="off" /></label>
          <label className="block"><span className="label">Work email (sign-in name)</span><input name="email" type="email" required defaultValue={user?.email} className="input" autoComplete="off" /></label>
        </div>
      </section>

      <section>
        <h3 className="mb-1 text-[13px] font-semibold uppercase tracking-wide text-navy">Role — what they may do</h3>
        <p className="mb-3 text-[12.5px] text-muted">Approvals and posting follow the role, whatever menus the user sees.</p>
        <div className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
          {ROLES.map(([v, l, d]) => (
            <label key={v} className={`flex cursor-pointer gap-3 rounded-xl border p-3 transition-colors ${role === v ? "border-brand bg-brand-soft/60" : "border-line hover:border-edge"} ${self && v !== "admin" ? "cursor-not-allowed opacity-50" : ""}`}>
              <input type="radio" name="role" value={v} checked={role === v} disabled={self && v !== "admin"} className="mt-0.5"
                onChange={() => { setRole(v); if (!touched) setResps(DEFAULT_RESPONSIBILITIES[v] ?? []); }} />
              <span className="leading-tight"><span className="block text-[13.5px] font-medium text-ink">{l}</span><span className="text-[12px] text-muted">{d}</span></span>
            </label>
          ))}
        </div>
      </section>

      <section>
        <div className="mb-1 flex items-end justify-between">
          <h3 className="text-[13px] font-semibold uppercase tracking-wide text-navy">Module access: which modules and pages they can open</h3>
          <button type="button" className="text-[12.5px] text-brand hover:underline" onClick={() => { setResps(DEFAULT_RESPONSIBILITIES[role] ?? []); setTouched(false); }}>Use defaults for this role</button>
        </div>
        <p className="mb-3 text-[12.5px] text-muted">Pages outside these modules are closed to the user, even by direct link. What they may do inside is set by their role.</p>
        <div className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
          {RESPONSIBILITIES.map((r) => {
            const on = resps.includes(r.code);
            return (
              <label key={r.code} className={`flex cursor-pointer gap-3 rounded-xl border p-3 transition-colors ${on ? "border-brand bg-brand-soft/60" : "border-line hover:border-edge"}`}>
                <input type="checkbox" name={`resp_${r.code}`} checked={on} onChange={() => toggle(r.code)} className="mt-0.5" />
                <span className="leading-tight"><span className="block text-[13.5px] font-medium text-ink">{r.name}</span>
                  <span className="text-[12px] text-muted">{r.groups.map((g) => g.title).join(" · ")}{r.setup.length ? " · Setup" : ""}</span></span>
              </label>
            );
          })}
        </div>
      </section>

      <section>
        <h3 className="mb-3 text-[13px] font-semibold uppercase tracking-wide text-navy">Sign-in</h3>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <label className="block">
            <span className="label">{user ? "Reset password (leave blank to keep the current one)" : "Temporary password"}</span>
            <div className="flex gap-2">
              <input name="newPassword" type={show ? "text" : "password"} value={password} onChange={(e) => setPassword(e.target.value)} required={!user}
                autoComplete="new-password" className="input font-mono" />
              <button type="button" className="btn shrink-0" onClick={() => { setPassword(tempPassword()); setShow(true); }}><Icon name="refresh" size={14} />Generate</button>
            </div>
            <span className="mt-1 block text-[12px] text-muted">At least 10 characters with letters and a number. {self ? "" : "The user must choose their own password at first sign-in."}</span>
          </label>
          <div className="space-y-2 pt-5 text-[13.5px]">
            <label className="flex items-start gap-2"><input type="checkbox" name="mfaRequired" defaultChecked={user ? user.mfaRequired : true} className="mt-0.5" />
              <span>Require two-factor sign-in<span className="block text-[12px] text-muted">The user sets up an authenticator app before they can use the system.</span></span></label>
            <label className="flex items-start gap-2"><input type="checkbox" name="isActive" defaultChecked={user?.isActive ?? true} disabled={self} className="mt-0.5" />
              <span>Active (can sign in){self && <input type="hidden" name="isActive" value="on" />}</span></label>
          </div>
        </div>
        {user && <p className="mt-2 text-[12px] text-muted">Resetting the password or deactivating the user signs them out everywhere.</p>}
      </section>
    </SubmitForm>
  );
}
