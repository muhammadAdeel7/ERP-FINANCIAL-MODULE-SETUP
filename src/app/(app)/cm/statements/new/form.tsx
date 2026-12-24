"use client";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { parseStatementCsv, type StatementLineInput } from "@/domain/cm/csv";
import { D, formatMoney, sum } from "@/domain/money";
import { createStatementAction } from "@/app/actions";
import { Card, Field } from "@/components/ui";
import { reach } from "@/lib/reach";

const blank = (): StatementLineInput => ({ txnDate: "", description: "", reference: "", amount: "" });

export function StatementForm({ banks, today }: { banks: { id: number; name: string }[]; today: string }) {
  const router = useRouter();
  const [bankAccountId, setBank] = useState(String(banks[0]?.id ?? ""));
  const [statementNo, setNo] = useState("");
  const [statementDate, setDate] = useState(today);
  const [openingBalance, setOpen] = useState("0");
  const [closingBalance, setClose] = useState("");
  const [lines, setLines] = useState<StatementLineInput[]>([blank()]);
  const [csv, setCsv] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const movement = useMemo(() => sum(lines.filter((l) => l.amount && !D(l.amount || 0).isNaN()).map((l) => l.amount)), [lines]);
  const expected = D(openingBalance || 0).plus(movement);
  const foots = closingBalance !== "" && expected.eq(D(closingBalance || 0));
  const set = (i: number, p: Partial<StatementLineInput>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...p } : l)));
  return (
    <div className="space-y-4">
      <Card title="Statement">
        <div className="grid grid-cols-1 gap-3 p-4 md:grid-cols-5">
          <Field label="Bank account"><select className="select" value={bankAccountId} onChange={(e) => setBank(e.target.value)}>{banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
          <Field label="Statement number"><input className="input" value={statementNo} onChange={(e) => setNo(e.target.value)} placeholder="e.g. MZN-2026-12" /></Field>
          <Field label="Statement date"><input type="date" className="input" value={statementDate} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Opening balance"><input className="input num" value={openingBalance} onChange={(e) => setOpen(e.target.value)} /></Field>
          <Field label="Closing balance"><input className="input num" value={closingBalance} onChange={(e) => setClose(e.target.value)} /></Field>
        </div>
      </Card>
      <Card title="Import from CSV" actions={<button type="button" className="btn" onClick={() => {
        try { const parsed = parseStatementCsv(csv); setLines(parsed.length ? parsed : [blank()]); setError(null); } catch (e) { setError((e as Error).message); }
      }}>Read CSV into lines</button>}>
        <div className="p-4">
          <textarea className="input code h-24" value={csv} onChange={(e) => setCsv(e.target.value)}
            placeholder={"Date,Description,Reference,Amount   (+ deposit, − withdrawal)\nor Date,Description,Reference,Withdrawal,Deposit\n03/12/2026,IBFT received,T1,,200000"} />
        </div>
      </Card>
      <Card title="Lines" actions={<button type="button" className="btn" onClick={() => setLines((l) => [...l, blank()])}>Add line</button>}>
        <table className="table">
          <thead><tr><th>Date</th><th>Description</th><th>Reference</th><th className="num">Amount (+ in / − out)</th><th></th></tr></thead>
          <tbody>{lines.map((l, i) => (
            <tr key={i}>
              <td><input type="date" className="input" value={l.txnDate} onChange={(e) => set(i, { txnDate: e.target.value })} /></td>
              <td><input className="input" value={l.description} onChange={(e) => set(i, { description: e.target.value })} /></td>
              <td><input className="input" value={l.reference ?? ""} onChange={(e) => set(i, { reference: e.target.value })} /></td>
              <td><input className="input num" value={l.amount} onChange={(e) => set(i, { amount: e.target.value })} /></td>
              <td><button type="button" className="btn btn-danger" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}>Remove</button></td>
            </tr>))}</tbody>
          <tfoot><tr><td colSpan={3}>Opening {formatMoney(openingBalance || 0)} + movement {formatMoney(movement.toFixed(2))} =</td>
            <td className={`num ${closingBalance === "" ? "" : foots ? "text-good" : "text-bad"}`}>{formatMoney(expected.toFixed(2))}</td><td className="text-[12px]">{closingBalance === "" ? "" : foots ? "matches closing" : "≠ closing"}</td></tr></tfoot>
        </table>
      </Card>
      <div className="flex items-center justify-end gap-3">
        {error && <span role="alert" className="mr-auto text-[13px] text-bad">{error}</span>}
        <button className="btn btn-primary" disabled={pending} onClick={() => start(async () => {
          setError(null);
          const r = await reach(createStatementAction({ bankAccountId: Number(bankAccountId), statementNo, statementDate, openingBalance, closingBalance,
            lines: lines.filter((l) => l.txnDate || l.amount) }));
          if (!r.ok) setError(r.error); else router.push(`/cm/statements/${r.data}`);
        })}>{pending ? "Saving…" : "Save statement"}</button>
      </div>
    </div>
  );
}
