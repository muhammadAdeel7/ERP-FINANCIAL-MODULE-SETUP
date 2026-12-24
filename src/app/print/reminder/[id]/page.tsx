import { notFound } from "next/navigation";
import { getCtx } from "@/lib/session";
import { today } from "@/lib/lookups";
import { getParty } from "@/domain/core/lookup";
import { DomainError } from "@/domain/core/errors";
import { formatMoney, sum } from "@/domain/money";
import { daysBetween } from "@/domain/core/dates";
import { openItems } from "@/domain/reports";
import { fmtDate } from "@/components/ui";
import { PrintBar } from "../../bar";

export const metadata = { title: "Payment reminder" };
/** Firmer wording the longer the oldest invoice has been overdue. */
const LETTER = [
  { from: 0, title: "Payment reminder", body: "Our records show that the invoices below are past their due date. If you have already paid, please accept our thanks and send us the details so that we can update your account. Otherwise, please arrange payment within seven days." },
  { from: 31, title: "Second payment reminder", body: "We wrote to you about the overdue invoices below and have not yet received payment. Please pay the full amount within seven days, or contact us at once if there is anything you dispute." },
  { from: 61, title: "Final reminder", body: "The invoices below remain unpaid well beyond our agreed terms. Unless we receive full payment within seven days, we may stop further supply and take the matter further without another notice." },
];
export default async function Reminder({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await getCtx(), id = Number((await params).id) || 0, now = today(), p = await getParty(ctx.db, ctx.companyId, id).catch((e) => { if (e instanceof DomainError) notFound(); throw e; }), late = (await openItems(ctx, "ar", now)).filter((i) => i.partyId === id && i.open.gt(0) && i.due < now).sort((a, b) => a.due.localeCompare(b.due)); if (!late.length) notFound();
  const oldest = daysBetween(late[0].due, now), l = LETTER.filter((x) => oldest >= x.from).at(-1)!, cell = { padding: "6px 8px", borderBottom: "1px solid #e2e8f0" }, num = { ...cell, textAlign: "right" as const };
  return (<>
    <PrintBar label={`${l.title}: ${p.legalName}`} back={`/ar/collections/${id}`} />
    <article style={{ background: "#fff", maxWidth: 760, margin: "24px auto", padding: 48, fontSize: 13, lineHeight: 1.6 }}>
      <b style={{ fontSize: 16 }}>{ctx.company.legalName}</b><p style={{ marginTop: 24 }}>{fmtDate(now)}</p><p style={{ marginTop: 16 }}>{p.legalName}{p.address && <><br />{p.address}</>}</p>
      <h1 style={{ fontSize: 17, fontWeight: 600, margin: "24px 0 12px" }}>{l.title}</h1><p>Dear Sir or Madam,</p><p style={{ marginTop: 8 }}>{l.body}</p>
      <table style={{ width: "100%", margin: "20px 0", borderCollapse: "collapse" }}><thead><tr><th style={{ ...cell, textAlign: "left" }}>Invoice</th><th style={{ ...cell, textAlign: "left" }}>Date</th><th style={{ ...cell, textAlign: "left" }}>Due</th><th style={num}>Days late</th><th style={num}>Rs outstanding</th></tr></thead><tbody>{late.map((i) => <tr key={i.id}><td style={cell}>{i.number}</td><td style={cell}>{fmtDate(i.date)}</td><td style={cell}>{fmtDate(i.due)}</td><td style={num}>{daysBetween(i.due, now)}</td><td style={num}>{formatMoney(i.open.toFixed(2))}</td></tr>)}<tr><td colSpan={4} style={{ ...cell, fontWeight: 600 }}>Total overdue</td><td style={{ ...num, fontWeight: 600 }}>{formatMoney(sum(late.map((i) => i.open)).toFixed(2))}</td></tr></tbody></table>
      <p>Yours faithfully,</p><p style={{ marginTop: 48 }}>Accounts department<br />{ctx.company.legalName}</p>
    </article>
  </>);
}
