import { asc, eq } from "drizzle-orm";
import { accounts, taxCodes, whtCategories, whtRates } from "@/db/schema";
import { getCtx } from "@/lib/session";
import { can } from "@/domain/core/permissions";
import { Badge, Card, Notice, PageHeader, fmtDate } from "@/components/ui";
import { NewVersionForm } from "./form";

export default async function TaxCodes() {
  const ctx = await getCtx();
  const codes = await ctx.db.select().from(taxCodes).where(eq(taxCodes.companyId, ctx.companyId)).orderBy(asc(taxCodes.jurisdiction), asc(taxCodes.code), asc(taxCodes.version));
  const accs = await ctx.db.select().from(accounts).where(eq(accounts.companyId, ctx.companyId));
  const ac = (id: number | null) => accs.find((a) => a.id === id)?.code ?? "—";
  const cats = await ctx.db.select().from(whtCategories).where(eq(whtCategories.companyId, ctx.companyId)).orderBy(asc(whtCategories.code));
  const rates = await ctx.db.select().from(whtRates);
  return (<>
    <PageHeader title="Tax codes and rates" subtitle="Versioned and effective-dated. A rate change adds a version; posted documents keep the version they used." />
    <div className="mb-4"><Notice>Rates are seeded from the December 2026 research report and are illustrative. A chartered accountant must confirm each rate before production use (items marked [verify]).</Notice></div>
    <Card title="Sales tax and provincial services tax" className="mb-4"><table className="table">
      <thead><tr><th>Code</th><th>Ver.</th><th>Name</th><th>Authority</th><th>Applies to</th><th>Category</th><th className="num">Rate</th><th>Input</th><th>Output / input a/c</th><th>Effective</th><th>Legal reference</th></tr></thead>
      <tbody>{codes.map((c) => <tr key={c.id} className={c.effectiveTo ? "opacity-60" : ""}>
        <td className="code">{c.code}</td><td>v{c.version}</td><td>{c.name}</td><td>{c.jurisdiction}</td><td className="capitalize">{c.appliesTo}</td><td className="capitalize">{c.taxCategory.replace("_", " ")}</td>
        <td className="num">{Number(c.rate)}%</td><td>{c.inputCreditable ? <Badge tone="good">creditable</Badge> : <Badge tone="warn">blocked</Badge>}</td>
        <td className="code">{ac(c.outputAccountId)} / {ac(c.inputAccountId)}</td><td className="whitespace-nowrap text-[12px]">{fmtDate(c.effectiveFrom)} → {c.effectiveTo ? fmtDate(c.effectiveTo) : "open"}</td><td className="text-[12px] text-muted">{c.legalRef}</td></tr>)}</tbody>
    </table></Card>
    {can(ctx, "tax.configure") && <Card title="Change a rate (new version)" className="mb-4"><NewVersionForm codes={[...new Set(codes.filter((c) => !c.effectiveTo).map((c) => c.code))]} /></Card>}
    <Card title="Withholding categories (income tax and Eleventh Schedule sales tax)"><table className="table">
      <thead><tr><th>Code</th><th>Category</th><th>Section</th><th>Base</th><th>Payable a/c</th><th>Company (ATL / non-ATL)</th><th>AOP</th><th>Individual</th></tr></thead>
      <tbody>{cats.map((c) => { const r = (t: string) => { const x = rates.find((y) => y.categoryId === c.id && y.payeeType === t); return x ? `${Number(x.rateAtl)}% / ${Number(x.rateNonAtl)}%` : "—"; };
        return <tr key={c.id}><td className="code">{c.code}</td><td>{c.name}</td><td>{c.section}</td><td className="text-[12px]">{c.base.replace(/_/g, " ")}</td><td className="code">{ac(c.payableAccountId)}</td><td>{r("company")}</td><td>{r("aop")}</td><td>{r("individual")}</td></tr>; })}</tbody>
    </table></Card>
  </>);
}
