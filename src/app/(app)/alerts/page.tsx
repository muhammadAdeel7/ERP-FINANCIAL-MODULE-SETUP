import Link from "next/link";
import { getCtx } from "@/lib/session";
import { today } from "@/lib/lookups";
import { alerts } from "@/domain/alerts";
import { canOpen } from "@/lib/responsibilities";
import { Badge, Card, Empty, PageHeader } from "@/components/ui";

const LEVEL = { high: ["bad", "act now"], medium: ["warn", "soon"], low: ["neutral", "for information"] } as const;
export default async function Alerts() {
  const ctx = await getCtx(), rows = (await alerts(ctx, today())).filter((a) => canOpen(a.href.split("?")[0], ctx.responsibilities, ctx.role));
  return (<>
    <PageHeader title="Alerts" subtitle="What needs attention today, from live figures. You see only the areas your responsibilities cover." />
    <Card>{rows.length === 0 ? <Empty>Nothing needs attention.</Empty> : <table className="table"><thead><tr><th>Urgency</th><th>Area</th><th>What</th></tr></thead><tbody>{rows.map((a, i) => <tr key={i}><td className="whitespace-nowrap"><Badge tone={LEVEL[a.level][0]}>{LEVEL[a.level][1]}</Badge></td><td>{a.area}</td><td><Link className="link" href={a.href}>{a.text}</Link></td></tr>)}</tbody></table>}</Card>
  </>);
}
