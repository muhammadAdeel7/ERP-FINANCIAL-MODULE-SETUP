import { AddMany } from "@/components/add-many";
import Link from "next/link";
import { and, asc, eq } from "drizzle-orm";
import { parties } from "@/db/schema";
import { getCtx } from "@/lib/session";
import { Badge, Card, Empty, PageHeader, Status, fmtDate } from "@/components/ui";

export default async function Parties({ searchParams }: { searchParams: Promise<{ type?: string }> }) {
  const { type } = await searchParams;
  const ctx = await getCtx();
  const rows = await ctx.db.select().from(parties).where(and(eq(parties.companyId, ctx.companyId),
    type === "customer" ? eq(parties.isCustomer, true) : type === "vendor" ? eq(parties.isVendor, true) : undefined)).orderBy(asc(parties.code));
  const title = type === "customer" ? "Customers" : type === "vendor" ? "Vendors" : "Customers and vendors";
  return (
    <>
      <PageHeader title={title} subtitle="NTN, STRN, provincial registration and Active Taxpayer List status drive every tax calculation."
        actions={<><Link className="btn btn-primary" href={`/parties/new${type ? `?type=${type}` : ""}`}>New {type ?? "party"}</Link><AddMany kind={type === "vendor" ? "suppliers" : "customers"} /></>} />
      <Card>{rows.length === 0 ? <Empty>None yet.</Empty> : (
        <table className="table">
          <thead><tr><th>Code</th><th>Legal name</th><th>Type</th><th>NTN / CNIC</th><th>STRN</th><th>Provincial</th><th>Province</th><th>ATL</th><th>Flags</th></tr></thead>
          <tbody>{rows.map((p) => (
            <tr key={p.id}>
              <td className="code"><Link className="link" href={`/parties/${p.id}`}>{p.code}</Link></td>
              <td>{p.legalName}<div className="text-[12px] text-muted">{[p.isCustomer && "Customer", p.isVendor && "Vendor"].filter(Boolean).join(" · ")}</div></td>
              <td className="capitalize">{p.registrationType}</td><td className="code">{p.ntn ?? p.cnic ?? "—"}</td><td className="code">{p.strn ?? "—"}</td>
              <td className="code">{p.provincialRegNo ? `${p.provincialAuthority} ${p.provincialRegNo}` : "—"}</td><td className="capitalize">{p.province}</td>
              <td><Status value={p.atlStatus} /><div className="text-[11.5px] text-muted">{p.atlCheckedOn ? `checked ${fmtDate(p.atlCheckedOn)}` : "never checked"}</div></td>
              <td className="space-x-1">{p.isNonResident && <Badge tone="info">Non-resident</Badge>}{p.onSimulatedInvoiceRegister && <Badge tone="bad">Simulated-invoice register</Badge>}{p.isSalesTaxRegistered && <Badge tone="good">ST registered</Badge>}</td>
            </tr>))}</tbody>
        </table>)}</Card>
    </>
  );
}
