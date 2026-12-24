import { getCtx } from "@/lib/session";
import { changePasswordAction } from "@/app/actions";
import { SubmitForm } from "@/components/client";
import { Card, Field, Notice, PageHeader } from "@/components/ui";

export default async function ChangePassword() {
  const ctx = await getCtx();
  const forced = ctx.user.mustChangePassword;
  return (
    <div className="max-w-xl">
      <PageHeader title={forced ? "Choose your password" : "Change password"} subtitle={ctx.user.email} />
      {forced && <div className="mb-4"><Notice tone="warn">You signed in with a temporary password from your administrator. Choose your own password to continue.</Notice></div>}
      <Card><SubmitForm action={changePasswordAction} submitLabel="Change password" resetOnSuccess  className="space-y-3 p-4">
        <Field label={forced ? "Temporary password" : "Current password"}><input name="current" type="password" autoComplete="current-password" required className="input" /></Field>
        <Field label="New password (10+ characters, letters and a number)"><input name="next" type="password" autoComplete="new-password" required className="input" /></Field>
        <Field label="Confirm new password"><input name="confirm" type="password" autoComplete="new-password" required className="input" /></Field>
      </SubmitForm></Card>
    </div>
  );
}
