import { getCtx } from "@/lib/session";
import { PER_MINUTE, listKeys, recentCalls } from "@/domain/api";
import { revokeKeyAction } from "@/app/module-actions";
import { ActionButton } from "@/components/client";
import { Tbl } from "@/components/kit";
import { Badge, Card, PageHeader, fmtDate } from "@/components/ui";
import { KeyForm } from "./form";

const when = (d: Date | null) => d?.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Karachi" }) ?? "never";
export default async function Api() {
  const ctx = await getCtx(), [keys, calls] = await Promise.all([listKeys(ctx), recentCalls(ctx)]);
  return (<>
    <PageHeader title="Access for other systems" subtitle="Keys that let another program read your figures or send events to the accounting hub. Each key can do only what the administrator who made it can." />
    <Card title="Keys"><Tbl head={["Name", "Starts with", "May", "Made by", "Expires", "Last used", "#Calls", ""]} empty="No keys yet." rows={keys.map((k) => [k.name, <span key="p" className="code">{k.prefix}…</span>, k.canWrite ? "Read and send events" : "Read only", k.by ?? "", k.expiresOn ? fmtDate(k.expiresOn) : "Never", when(k.lastUsedAt), k.calls, k.revokedAt ? <Badge key="r" tone="bad">stopped</Badge> : <ActionButton key="s" variant="danger" action={revokeKeyAction.bind(null, k.id)} confirm={`Stop the key "${k.name}"? Programs using it lose access at once.`}>Stop</ActionButton>])} /></Card>
    <KeyForm />
    <Card className="mt-4" title="How to use it"><div className="space-y-2 px-4 py-3 text-[13px]"><p>Send the key in the header <code className="code">Authorization: Bearer &lt;key&gt;</code>. At most {PER_MINUTE} calls a minute.</p><ul className="list-disc space-y-1 pl-5"><li><code className="code">GET /api/v1/accounts</code>, <code className="code">/parties</code>, <code className="code">/invoices</code>, <code className="code">/bills</code>: 200 at a time. Pass <code className="code">?after=</code> with the <code className="code">next</code> value to get more.</li><li><code className="code">GET /api/v1/trial-balance?from=2026-07-01&amp;to=2026-12-31</code></li><li><code className="code">POST /api/v1/events</code> with <code className="code">{`{"events":[{"type":"shop_sale","reference":"S-1","date":"2026-12-01","data":{"total":"1000"}}]}`}</code></li></ul></div></Card>
    <Card className="mt-4" title="Latest calls"><Tbl head={["When", "Key", "Call", "#Result"]} empty="No calls yet." rows={calls.map(({ c, key }) => [when(c.at), key, <span key="c" className="code">{c.method} {c.path}</span>, c.status])} /></Card>
  </>);
}
