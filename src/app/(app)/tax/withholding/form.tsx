"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { depositWithholdingAction } from "@/app/actions";
import { fmtDate } from "@/components/ui";
import { formatMoney } from "@/domain/money";
import { reach } from "@/lib/reach";

type Row = { id: number; date: string; party: string; ntn: string; section: string; category: string; base: string; rate: string; amount: string; atl: string; challan: string | null; depositedOn: string | null };

export function DepositForm({ rows, banks, canFile }: { rows: Row[]; banks: { id: number; name: string }[]; canFile: boolean }) {
  const router = useRouter();
  const [sel, setSel] = useState<number[]>([]);
  const [cpr, setCpr] = useState(""); const [date, setDate] = useState(new Date().toISOString().slice(0, 10)); const [bank, setBank] = useState(banks[0] ? String(banks[0].id) : "");
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const total = rows.filter((r) => sel.includes(r.id)).reduce((a, r) => a + Number(r.amount), 0);
  return (<>
    <table className="table"><thead><tr><th /><th>Date</th><th>Payee</th><th>NTN/CNIC</th><th>Section</th><th>ATL at payment</th><th className="num">Base</th><th className="num">Rate</th><th className="num">Withheld</th><th>CPR / deposited</th></tr></thead>
      <tbody>{rows.map((r) => <tr key={r.id}>
        <td>{!r.challan && canFile && <input type="checkbox" checked={sel.includes(r.id)} onChange={(e) => setSel((s) => e.target.checked ? [...s, r.id] : s.filter((x) => x !== r.id))} />}</td>
        <td>{fmtDate(r.date)}</td><td>{r.party}</td><td className="code">{r.ntn}</td><td>{r.section}<div className="text-[11.5px] text-muted">{r.category}</div></td><td>{r.atl}</td>
        <td className="num">{formatMoney(r.base)}</td><td className="num">{Number(r.rate)}%</td><td className="num">{formatMoney(r.amount)}</td>
        <td className="code text-[12px]">{r.challan ? `${r.challan} · ${fmtDate(r.depositedOn)}` : <span className="text-warn">not deposited</span>}</td></tr>)}</tbody></table>
    {canFile && sel.length > 0 && <div className="flex flex-wrap items-end justify-end gap-2 border-t border-line px-4 py-3">
      <span className="mr-auto text-[13px]">Deposit {sel.length} deduction(s), total <b>{formatMoney(total)}</b></span>
      <input className="input !w-40" placeholder="CPR number" value={cpr} onChange={(e) => setCpr(e.target.value)} />
      <input type="date" className="input !w-40" value={date} onChange={(e) => setDate(e.target.value)} />
      <select className="select !w-56" value={bank} onChange={(e) => setBank(e.target.value)}>{banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
      <button className="btn btn-primary" disabled={pending || !cpr} onClick={() => start(async () => { const r = await reach(depositWithholdingAction({ entryIds: sel, bankAccountId: Number(bank), date, cprNo: cpr })); if (r.ok) { setSel([]); router.refresh(); } else setErr(r.error); })}>Post deposit</button>
      {err && <div className="w-full text-right text-[12px] text-bad">{err}</div>}
    </div>}
  </>);
}
