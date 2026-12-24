"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { confirmMfaAction, disableMfaAction, regenerateRecoveryAction, startMfaAction } from "@/app/actions";
import { reach } from "@/lib/reach";

function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const text = codes.join("\n");
  return (
    <div className="rounded-xl border border-line bg-paper p-4">
      <h3 className="text-[14px] font-semibold text-navy">Save your recovery codes</h3>
      <p className="mt-1 text-[13px] text-muted">Each code signs you in once if you lose your phone. They are shown only now: store them in a password manager or print them.</p>
      <ol className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1 font-mono text-[14px] sm:grid-cols-5">{codes.map((c) => <li key={c}>{c}</li>)}</ol>
      <div className="mt-4 flex gap-2">
        <button type="button" className="btn" onClick={() => navigator.clipboard.writeText(text)}>Copy</button>
        <a className="btn" download="asani-recovery-codes.txt" href={`data:text/plain;charset=utf-8,${encodeURIComponent(`asani.io Financials recovery codes\n\n${text}\n`)}`}>Download</a>
        <button type="button" className="btn btn-primary ml-auto" onClick={onDone}>I have saved them</button>
      </div>
    </div>
  );
}

const codeInput = "input !w-44 text-center font-mono text-[18px] tracking-[0.3em]";

export function MfaSetup({ initial }: { initial: { secret: string; qr: string } | null }) {
  const [pending, start] = useTransition();
  const [enrol, setEnrol] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);

  if (codes) return <RecoveryCodes codes={codes} onDone={() => window.location.reload()} />;
  if (!enrol) return (
    <div>
      {error && <p role="alert" className="mb-2 text-[13px] text-bad">{error}</p>}
      <button className="btn btn-primary" disabled={pending} onClick={() => start(async () => {
        const r = await reach(startMfaAction()); if (r.ok) setEnrol(r.data); else setError(r.error);
      })}>{pending ? "Preparing…" : "Set up authenticator app"}</button>
    </div>
  );
  return (
    <div className="grid gap-6 md:grid-cols-[200px_1fr]">
      <div>
        <div className="w-[200px] rounded-xl border border-line bg-white p-2" dangerouslySetInnerHTML={{ __html: enrol.qr }} aria-label="QR code to scan with your authenticator app" role="img" />
      </div>
      <form className="space-y-3 text-[13.5px]" onSubmit={(e) => {
        e.preventDefault();
        const code = String(new FormData(e.currentTarget).get("code") ?? "");
        setError(null);
        start(async () => { const r = await reach(confirmMfaAction(code)); if (r.ok) setCodes(r.data); else setError(r.error); });
      }}>
        <p><b>1.</b> Open your authenticator app and scan the code.</p>
        <p className="text-muted">Can&apos;t scan? Enter this key instead: <code className="select-all rounded bg-paper px-1.5 py-0.5 font-mono text-[12.5px] text-ink">{enrol.secret.match(/.{1,4}/g)?.join(" ")}</code></p>
        <p><b>2.</b> Type the 6-digit code it shows.</p>
        <div className="flex items-center gap-3">
          <input name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} required placeholder="123456" className={codeInput} aria-label="6-digit code" />
          <button className="btn btn-primary whitespace-nowrap" disabled={pending}>{pending ? "Checking…" : "Turn on"}</button>
        </div>
        {error && <p role="alert" className="text-[13px] text-bad">{error}</p>}
      </form>
    </div>
  );
}

export function MfaManage({ recoveryLeft, required }: { recoveryLeft: number; required: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [mode, setMode] = useState<"none" | "regen" | "off">("none");
  if (codes) return <RecoveryCodes codes={codes} onDone={() => { setCodes(null); setMode("none"); router.refresh(); }} />;
  return (
    <div className="space-y-4 text-[13.5px]">
      <p>Recovery codes left: <b className={recoveryLeft <= 2 ? "text-bad" : ""}>{recoveryLeft} of 10</b>{recoveryLeft <= 2 && " — make new ones now."}</p>
      <div className="flex flex-wrap gap-2">
        <button className="btn" onClick={() => { setMode("regen"); setError(null); }}>New recovery codes</button>
        {!required && <button className="btn btn-danger" onClick={() => { setMode("off"); setError(null); }}>Turn off</button>}
      </div>
      {required && <p className="text-[12.5px] text-muted">Your administrator requires two-factor sign-in, so it cannot be turned off. If you lose your phone, use a recovery code or ask an administrator to reset it.</p>}
      {mode !== "none" && (
        <form className="flex flex-wrap items-end gap-3 rounded-xl border border-line bg-paper p-4" onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const code = String(f.get("code") ?? ""), password = String(f.get("password") ?? "");
          setError(null);
          start(async () => {
            if (mode === "regen") { const r = await reach(regenerateRecoveryAction(code)); if (r.ok) setCodes(r.data); else setError(r.error); }
            else { const r = await reach(disableMfaAction(password, code)); if (r.ok) { setMode("none"); router.refresh(); } else setError(r.error); }
          });
        }}>
          {mode === "off" && <label className="block"><span className="label">Password</span><input name="password" type="password" autoComplete="current-password" required className="input" /></label>}
          <label className="block"><span className="label">Code from your app</span><input name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} required className={codeInput} /></label>
          <button className={`btn ${mode === "off" ? "btn-danger" : "btn-primary"}`} disabled={pending}>{pending ? "Working…" : mode === "off" ? "Turn off two-factor" : "Make new codes"}</button>
          <button type="button" className="btn" onClick={() => setMode("none")}>Cancel</button>
          {error && <p role="alert" className="w-full text-[13px] text-bad">{error}</p>}
        </form>
      )}
    </div>
  );
}
