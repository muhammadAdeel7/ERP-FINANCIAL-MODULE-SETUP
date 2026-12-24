import { getCtx } from "@/lib/session";
import { balanceSheet, incomeStatement } from "@/domain/reports";
import { Card, Money, Notice, PageHeader } from "@/components/ui";

type Sec = { lines: { code: string; name: string; amount: string }[]; total: string };
function Section({ title, s, cmp }: { title: string; s: Sec; cmp?: Sec }) {
  if (!s.lines.length && !cmp?.lines.length) return null;
  const codes = [...new Set([...s.lines.map((l) => l.code), ...(cmp?.lines.map((l) => l.code) ?? [])])].sort();
  return (<>
    <tr><td colSpan={3} className="pt-4 font-semibold">{title}</td></tr>
    {codes.map((c) => { const a = s.lines.find((l) => l.code === c); const b = cmp?.lines.find((l) => l.code === c);
      return <tr key={c}><td className="pl-6"><span className="code text-muted">{c}</span> {(a ?? b)!.name}</td><td className="num"><Money value={a?.amount ?? 0} /></td>{cmp && <td className="num text-muted"><Money value={b?.amount ?? 0} /></td>}</tr>; })}
    <tr><td className="pl-6 font-medium">Total {title.toLowerCase()}</td><td className="num font-medium"><Money value={s.total} /></td>{cmp && <td className="num text-muted"><Money value={cmp.total} /></td>}</tr>
  </>);
}

export default async function Financials({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; cfrom?: string; cto?: string }> }) {
  const sp = await searchParams;
  const ctx = await getCtx();
  const from = sp.from ?? "2026-07-01", to = sp.to ?? "2027-06-30";
  const cfrom = sp.cfrom ?? "", cto = sp.cto ?? "";
  const is = await incomeStatement(ctx, from, to);
  const cis = cfrom && cto ? await incomeStatement(ctx, cfrom, cto) : undefined;
  const bs = await balanceSheet(ctx, to, from);
  const row = (label: string, v: string, c?: string, strong = false) => <tr className={strong ? "font-semibold" : ""}><td>{label}</td><td className="num"><Money value={v} /></td>{cis && <td className="num text-muted"><Money value={c ?? 0} /></td>}</tr>;
  return (<>
    <PageHeader title="Financial statements" subtitle="IFRS-style layout from posted data, with an optional comparative period. Notes and Companies Act 2017 formats: roadmap phase 7." />
    <form className="mb-4 flex flex-wrap items-end gap-2">
      <label><span className="label">From</span><input type="date" name="from" defaultValue={from} className="input" /></label>
      <label><span className="label">To</span><input type="date" name="to" defaultValue={to} className="input" /></label>
      <label><span className="label">Comparative from</span><input type="date" name="cfrom" defaultValue={cfrom} className="input" /></label>
      <label><span className="label">Comparative to</span><input type="date" name="cto" defaultValue={cto} className="input" /></label>
      <button className="btn">Run</button>
    </form>
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Card title="Statement of profit or loss"><table className="table">
        <thead><tr><th /><th className="num">{from} – {to}</th>{cis && <th className="num">Comparative</th>}</tr></thead>
        <tbody>
          <Section title="Revenue" s={is.revenue} cmp={cis?.revenue} />
          <Section title="Cost of sales" s={is.cos} cmp={cis?.cos} />
          {row("Gross profit", is.grossProfit, cis?.grossProfit, true)}
          <Section title="Operating expenses" s={is.opex} cmp={cis?.opex} />
          {row("Operating profit", is.operatingProfit, cis?.operatingProfit, true)}
          <Section title="Other income and expenses (net)" s={is.other} cmp={cis?.other} />
          {row("Profit before tax", is.profitBeforeTax, cis?.profitBeforeTax, true)}
          <Section title="Taxation" s={is.tax} cmp={cis?.tax} />
          {row("Profit after tax", is.profitAfterTax, cis?.profitAfterTax, true)}
        </tbody></table></Card>
      <Card title={`Statement of financial position at ${to}`}>
        {!bs.balanced && <div className="p-3"><Notice tone="bad">Assets do not equal liabilities plus equity.</Notice></div>}
        <table className="table"><tbody>
          <Section title="Assets" s={bs.assets} />
          <Section title="Liabilities" s={bs.liabilities} />
          <Section title="Equity" s={bs.equity} />
          {bs.system.lines.length > 0 && <Section title="System and clearing (should be nil)" s={bs.system} />}
          {row("Current year profit (unappropriated)", bs.currentYearProfit)}
          {row("Total equity", bs.totalEquity, undefined, true)}
          {row("Total liabilities and equity", bs.totalLiabilitiesAndEquity, undefined, true)}
        </tbody></table></Card>
    </div>
  </>);
}
