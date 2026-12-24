import { asc, eq } from "drizzle-orm";
import { fiscalYears } from "@/db/schema";
import { getCtx } from "@/lib/session";
import { Card, PageHeader, fmtDate } from "@/components/ui";

export default async function Company() {
  const ctx = await getCtx();
  const c = ctx.company;
  const fys = await ctx.db.select().from(fiscalYears).where(eq(fiscalYears.companyId, ctx.companyId)).orderBy(asc(fiscalYears.startDate));
  const row = (k: string, v: React.ReactNode) => <div className="grid grid-cols-1 gap-x-4 md:grid-cols-[260px_1fr] border-b border-line px-4 py-2 text-[13px] last:border-0"><dt className="text-muted">{k}</dt><dd>{v}</dd></div>;
  return (
    <>
      <PageHeader title="Company and legal entity" subtitle="Registration details printed on invoices and used by the tax engine. Changes go through your administrator and are audited." />
      <Card title="Legal entity"><dl>
        {row("Legal name", c.legalName)}{row("NTN", c.ntn)}{row("Sales tax registration (STRN)", c.strn)}{row("Provincial registration", c.provincialRegNo)}
        {row("Province of head office", c.province.toUpperCase())}{row("Registration type", c.registrationType)}{row("Base currency", c.baseCurrency)}
        {row("Fiscal year starts", c.fiscalYearStartMonth === 7 ? "1 July (tax year ends 30 June)" : `month ${c.fiscalYearStartMonth}`)}
        {row("Sales tax withholding agent (Eleventh Schedule)", c.isStWithholdingAgent ? "Yes" : "No")}
        {row("Post invoices before FBR acceptance", c.postBeforeEinvoiceAcceptance ? "Yes — e-invoice status shown on each invoice" : "No")}
      </dl></Card>
      <Card className="mt-4" title="Fiscal years"><table className="table"><thead><tr><th>Code</th><th>Tax year</th><th>From</th><th>To</th></tr></thead>
        <tbody>{fys.map((f) => <tr key={f.id}><td className="code">{f.code}</td><td>{f.taxYear}</td><td>{fmtDate(f.startDate)}</td><td>{fmtDate(f.endDate)}</td></tr>)}</tbody></table></Card>
    </>
  );
}
