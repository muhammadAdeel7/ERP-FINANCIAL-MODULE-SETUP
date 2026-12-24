import Link from "next/link";
import { getCtx } from "@/lib/session";
import { Card, PageHeader } from "@/components/ui";
import { UserForm } from "../user-form";

export default async function NewUser() {
  await getCtx();
  return (
    <div className="max-w-5xl">
      <PageHeader title="Add user" subtitle="Give the person a role, the modules they need and a temporary password to pass on privately."
        actions={<Link href="/setup/users" className="btn">Back to users</Link>} />
      <Card><UserForm /></Card>
    </div>
  );
}
