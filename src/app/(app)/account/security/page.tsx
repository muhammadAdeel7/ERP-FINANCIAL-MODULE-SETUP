import QRCode from "qrcode";
import { getCtx } from "@/lib/session";
import { mfaStatus, pendingEnrollment } from "@/domain/security";
import { Badge, Card, Notice, PageHeader, fmtDate } from "@/components/ui";
import { MfaSetup, MfaManage } from "./forms";

export default async function Security({ searchParams }: { searchParams: Promise<{ required?: string }> }) {
  const ctx = await getCtx();
  const { required } = await searchParams;
  const st = await mfaStatus(ctx);
  const pending = st.enabled ? null : await pendingEnrollment(ctx);
  const qr = pending ? await QRCode.toString(pending.uri, { type: "svg", margin: 1, errorCorrectionLevel: "M", color: { dark: "#1c2a3a", light: "#ffffff" } }) : null;
  return (
    <div className="max-w-3xl">
      <PageHeader title="Security and two-factor sign-in" subtitle={ctx.user.email} />
      {required && !st.enabled && <div className="mb-4"><Notice tone="warn">Your administrator requires two-factor sign-in for your account. Set it up to continue.</Notice></div>}
      <Card title="Two-factor sign-in" actions={st.enabled ? <Badge tone="good">on since {fmtDate(st.enabledAt!)}</Badge> : <Badge tone="warn">off</Badge>}>
        <div className="p-4">
          <p className="mb-4 text-[13.5px] text-muted">
            After your password, you also enter a 6-digit code from an authenticator app on your phone (Google Authenticator,
            Microsoft Authenticator, 1Password, Authy). Someone who learns your password still cannot sign in without your phone.
          </p>
          {st.enabled
            ? <MfaManage recoveryLeft={st.recoveryLeft} required={st.required} />
            : <MfaSetup initial={pending && qr ? { secret: pending.secret, qr } : null} />}
        </div>
      </Card>
      <Card className="mt-4" title="Password">
        <div className="flex items-center justify-between p-4 text-[13.5px]">
          <span className="text-muted">Change the password you sign in with.</span>
          <a className="btn" href="/account/password">Change password</a>
        </div>
      </Card>
    </div>
  );
}
