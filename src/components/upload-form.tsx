"use client";
/** Upload data: choose what, choose the file, match the columns, check, import. */
import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { checkUploadAction, importUploadAction } from "@/app/upload-actions";
import type { UploadCheck } from "@/domain/upload";
import { AREAS, matchColumns, type Mapping, type UploadKind } from "@/domain/upload/kinds";
import { templateFile } from "@/domain/upload/template";
import { reach } from "@/lib/reach";
import { readRowsFile } from "@/lib/read-file";
import { readTable } from "@/lib/read-table";
import { Icon } from "./icons";
import { Card, Notice } from "./ui";

const navy = "btn !rounded-full !border-[#24477a] !bg-[#24477a] !px-5 !font-semibold !text-white hover:!bg-[#1b3966]";
const count = (n: number, d: UploadKind) => `${n.toLocaleString("en")} ${n === 1 ? d.one : d.many}`;
export type KindOption = { key: string; def: UploadKind };

function Rows({ title, rows, total, tone }: { title: string; rows: { row: number; text: string }[]; total: number; tone: "bad" | "muted" }) {
  return (
    <div className="mt-4">
      <h3 className={`text-[13.5px] font-semibold ${tone === "bad" ? "text-bad" : "text-navy"}`}>{title}</h3>
      <div className="mt-2 max-h-64 overflow-y-auto rounded-2xl border border-line">
        <table className="table"><thead><tr><th className="w-[90px]">Excel row</th><th>{tone === "bad" ? "What to fix" : "Already here"}</th></tr></thead>
          <tbody>{rows.map((r, i) => <tr key={i}><td>{r.row}</td><td>{r.text}</td></tr>)}</tbody></table>
      </div>
      {total > rows.length && <p className="mt-1 text-[12.5px] text-muted">The first {rows.length} are shown.</p>}
    </div>
  );
}

/** `narrow` is for the side panel, where there is room for two columns only. */
export function UploadForm({ kinds, initial, narrow = false }: { kinds: KindOption[]; initial: string; narrow?: boolean }) {
  const [kind, setKind] = useState(initial), [text, setText] = useState(""), [file, setFile] = useState(""), [pasting, setPasting] = useState(false);
  const [map, setMap] = useState<Mapping>({}), [check, setCheck] = useState<UploadCheck | null>(null), [error, setError] = useState<string | null>(null), [done, setDone] = useState<{ text: string; id: number } | null>(null);
  const [busy, start] = useTransition(), [over, setOver] = useState(false);
  const defOf = (k: string) => (kinds.find((x) => x.key === k) ?? kinds[0]).def, def = defOf(kind), areas = AREAS.filter((a) => kinds.some((k) => k.def.area === a)), table = useMemo(() => (text.trim() ? readTable(text) : null), [text]);
  const clear = () => { setText(""); setFile(""); setMap({}); setCheck(null); setError(null); };
  const load = (t: string, name: string, k = kind) => { setText(t); setFile(name); setMap(t.trim() ? matchColumns(defOf(k), readTable(t).head) : {}); setCheck(null); setError(null); setDone(null); };
  const choose = (k: string) => { setKind(k); setDone(null); if (text) load(text, file, k); };
  const open = async (f?: File) => {
    if (!f) return; setDone(null);
    if (f.size > 5 * 1024 * 1024) { clear(); setError("The file is larger than 5 MB. Split it into smaller files."); return; }
    const r = await readRowsFile(f); if ("error" in r) { clear(); setError(r.error); return; }
    if (r.text.length > 5 * 1024 * 1024) { clear(); setError("This file holds too much for one upload. Split it into smaller files."); return; }
    setPasting(false); load(r.text, r.sheet ? `${f.name}, sheet ${r.sheet}` : f.name);
  };
  const template = () => {
    const a = document.createElement("a"), url = URL.createObjectURL(new Blob([templateFile(def)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
    a.href = url; a.download = `${def.label.toLowerCase().replace(/[^a-z]+/g, "-")}-template.xlsx`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const missing = table ? def.columns.filter((c) => c.required && !((map[c.key] ?? -1) >= 0)) : [];
  const runCheck = () => start(async () => { setError(null); const r = await reach(checkUploadAction(kind, text, map)); if (r.ok) setCheck(r.data); else { setCheck(null); setError(r.error); } });
  const runImport = () => start(async () => {
    setError(null); const r = await reach(importUploadAction(kind, text, map, file));
    if (r.ok) { clear(); setPasting(false); setDone({ id: r.data.id, text: `${count(r.data.added, def)} ${def.direct ? "added and posted to the ledger" : "added"}.${r.data.skipped ? ` Already here and left as is: ${r.data.skipped}.` : ""}` }); } else setError(r.error);
  });
  const first = table?.rows[0]?.c ?? [];

  return (
    <div className="space-y-4">
      {kinds.length > 1 && <div className="rounded-3xl border border-line bg-panel p-3">
        <div role="group" aria-label="Part of the system" className="flex flex-wrap gap-1 border-b border-line pb-2">
          {areas.map((a) => <button key={a} type="button" aria-pressed={a === def.area} disabled={busy} onClick={() => choose(kinds.find((k) => k.def.area === a)!.key)}
            className={`rounded-full px-3.5 py-1.5 text-[13px] font-medium transition-colors duration-200 ${a === def.area ? "bg-brand-soft text-navy" : "text-muted hover:bg-hover hover:text-navy"}`}>{a}</button>)}
        </div>
        <div role="group" aria-label="What are you uploading?" className="flex flex-wrap gap-2 pt-3">
          {kinds.filter((k) => k.def.area === def.area).map((k) => <button key={k.key} type="button" aria-pressed={k.key === kind} disabled={busy} onClick={() => choose(k.key)}
            className={`rounded-full px-4 py-1.5 text-[13px] font-medium transition-colors duration-200 ${k.key === kind ? "bg-[#24477a] text-white" : "border border-line bg-panel text-navy hover:bg-hover"}`}>{k.def.label}</button>)}
        </div>
      </div>}
      {done && <Notice tone="good">{done.text} <Link className="font-semibold underline" href={`/setup/upload/${done.id}`}>See what was added</Link></Notice>}

      <Card title={`1. Choose the ${def.label.toLowerCase()} file`} className="!rounded-3xl" actions={<button type="button" className="btn !rounded-full !py-1" onClick={template}>Download Excel template</button>}>
        <div className="p-4">
          <p className="mb-3 text-[13px] text-muted">{def.note}</p>
          {pasting ? <textarea aria-label="Rows copied from Excel" autoFocus className="input code h-40 !rounded-2xl" value={text} disabled={busy} onChange={(e) => load(e.target.value, e.target.value ? "pasted rows" : "")} placeholder="Copy the rows in Excel, with the headings, and paste them here" /> : (
            <label onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); if (!busy) void open(e.dataTransfer.files[0]); }}
              className={`flex cursor-pointer flex-col items-center gap-1 rounded-3xl border-2 border-dashed px-4 py-6 text-center transition-colors duration-200 focus-within:border-[#24477a] ${over ? "border-[#24477a] bg-brand-soft" : "border-line hover:bg-tint"}`}>
              <Icon name="layers" size={24} className="text-navy" />
              <span className="text-[14px] font-semibold text-navy">{file || "Choose an Excel file, or drop it here"}</span>
              <span className="text-[12.5px] text-muted">{table ? `${table.rows.length.toLocaleString("en")} rows. Choose again to replace it.` : "Excel workbook (.xlsx) or CSV"}</span>
              <input type="file" accept=".xlsx,.xlsm,.csv,.txt" className="sr-only" disabled={busy} onChange={(e) => { const el = e.currentTarget; void open(el.files?.[0]).finally(() => { el.value = ""; }); }} />
            </label>)}
          <button type="button" className="link mt-2 text-[12.5px]" disabled={busy} onClick={() => { clear(); setPasting(!pasting); }}>{pasting ? "Choose a file instead" : "Or paste rows from Excel"}</button>
        </div>
      </Card>

      {table && <Card title="2. Match the columns" className="!rounded-3xl">
        <div className="p-4">
          <p className="mb-3 text-[13px] text-muted">On the left is what the system needs; choose the heading in your file that holds it. Columns you leave as Not in my file are left blank.</p>
          <div className={`grid grid-cols-1 gap-3 md:grid-cols-2 ${narrow ? "" : "xl:grid-cols-3"}`}>
            {def.columns.map((c) => {
              const at = map[c.key] ?? -1;
              return <label key={c.key} className="block"><span className="label">{c.label}{c.required && <span className="text-bad"> (needed)</span>}</span>
                <select className="select" value={at} disabled={busy} onChange={(e) => { setMap({ ...map, [c.key]: Number(e.target.value) }); setCheck(null); }}>
                  <option value={-1}>Not in my file</option>{table.head.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}</select>
                <span className="mt-0.5 block truncate text-[11.5px] text-muted">{at >= 0 && first[at] ? `First row: ${first[at]}` : c.hint}</span></label>;
            })}
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
            {missing.length > 0 && <span className="mr-auto text-[13px] text-bad">Choose the column for {missing.map((c) => c.label).join(", ")}.</span>}
            {!check && <button type="button" className={navy} disabled={busy || missing.length > 0 || !table.rows.length} onClick={runCheck}>{busy ? "Checking…" : "Check the file"}</button>}
          </div>
        </div>
      </Card>}
      {error && <div role="alert"><Notice tone="bad">{error}</Notice></div>}

      {check && <Card title="3. Check and import" className="!rounded-3xl">
        <div className="p-4" aria-live="polite">
          <div className="flex flex-wrap gap-2 text-[13px] font-medium">
            <span className="rounded-full bg-good-soft px-3 py-1 text-good">{count(check.ready, def)} ready to add</span>
            {check.existing > 0 && <span className="rounded-full bg-brand-soft px-3 py-1 text-navy">{check.existing.toLocaleString("en")} already here</span>}
            {check.wrong > 0 && <span className="rounded-full bg-bad-soft px-3 py-1 text-bad">{check.wrong.toLocaleString("en")} {check.wrong === 1 ? "row" : "rows"} to fix</span>}
          </div>
          {check.wrong > 0 && <Rows title="Fix these rows in Excel, save the file and choose it again. Nothing has been saved." rows={check.mistakes} total={check.wrong} tone="bad" />}
          {def.posts && check.wrong === 0 && check.ready > 0 && <div className="mt-4"><Notice>These are posted to the ledger as soon as you import them. They cannot be undone together, only reversed one by one.</Notice></div>}
          {def.direct && check.wrong === 0 && check.ready > 0 && <div className="mt-4"><Notice>These are posted to the ledger as soon as you import them, without approval. Undo reverses them.</Notice></div>}
          {check.warnings.length > 0 && <div className="mt-4 space-y-2">{check.warnings.map((w) => <Notice key={w}>{w}</Notice>)}</div>}
          {check.sample.length > 0 && <div className="mt-4 overflow-x-auto rounded-2xl border border-line"><table className="table"><thead><tr><th>Code</th><th>Name</th><th>Details</th></tr></thead>
            <tbody>{check.sample.map((s, i) => <tr key={i}><td className="code">{s.code}</td><td>{s.name}</td><td className="text-muted">{s.detail}</td></tr>)}</tbody></table></div>}
          {check.ready > check.sample.length && <p className="mt-1 text-[12.5px] text-muted">The first {check.sample.length} of {check.ready.toLocaleString("en")} are shown.</p>}
          {check.existing > 0 && <Rows title="These are already in the system and will stay as they are" rows={check.existingRows} total={check.existing} tone="muted" />}
          <div className="mt-4 flex items-center justify-end gap-3">
            <button type="button" className="btn !rounded-full" disabled={busy} onClick={clear}>Start again</button>
            {check.wrong === 0 && check.ready > 0 && <button type="button" className={navy} disabled={busy} onClick={runImport}>{busy ? "Importing…" : `Import ${count(check.ready, def)}`}</button>}
          </div>
        </div>
      </Card>}
    </div>
  );
}
