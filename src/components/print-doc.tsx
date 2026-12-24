/** One printed document: letterhead, parties, details, lines, totals, amount in words, signatures. */
import QRCode from "qrcode";
import type { PrintDoc } from "@/domain/documents";

const fmt = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }) : d);

export async function PrintDocument({ doc }: { doc: PrintDoc }) {
  const qr = doc.qr ? await QRCode.toString(doc.qr, { type: "svg", margin: 0, width: 96 }) : null;
  return (
    <article className="doc">
      {doc.draft && <div className="doc-draft" aria-hidden>DRAFT</div>}
      <header className="doc-head">
        <div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/asani-logo.png" alt="asani.io" className="doc-logo" />
          <div className="doc-co">{doc.company ?? doc.parties[0]?.name}</div>
        </div>
        <div className="doc-title">
          <h1>{doc.title}</h1>
          <div className="doc-no">{doc.number}</div>
          <div>{fmt(doc.date)}</div>
          {doc.draft && <div className="doc-flag">Draft: not yet posted</div>}
        </div>
      </header>

      <section className="doc-parties">
        {doc.parties.map((p) => (
          <div key={p.heading}><h2>{p.heading}</h2><div className="doc-pname">{p.name}</div>{p.lines.map((l) => <div key={l}>{l}</div>)}</div>))}
        {qr && <div className="doc-qr"><div dangerouslySetInnerHTML={{ __html: qr }} /><small>Verify on FBR</small></div>}
      </section>

      <dl className="doc-meta">{doc.meta.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{/^\d{4}-\d{2}-\d{2}$/.test(v) ? fmt(v) : v}</dd></div>)}</dl>

      <table className="doc-table">
        <thead><tr>{doc.table.cols.map((c) => <th key={c.label} className={c.num ? "n" : ""}>{c.label}</th>)}</tr></thead>
        <tbody>{doc.table.rows.length === 0 ? <tr><td colSpan={doc.table.cols.length} className="doc-empty">No lines.</td></tr>
          : doc.table.rows.map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j} className={doc.table.cols[j]?.num ? "n" : ""}>{/^\d{4}-\d{2}-\d{2}$/.test(v) ? fmt(v) : v}</td>)}</tr>)}</tbody>
      </table>

      <div className="doc-foot">
        <div className="doc-words">{doc.words && <><h2>Amount in words</h2><p>{doc.words}</p></>}
          {doc.notes?.length ? <><h2>Notes</h2>{doc.notes.map((n) => <p key={n}>{n}</p>)}</> : null}</div>
        <table className="doc-totals"><tbody>{doc.totals.map(([k, v, strong]) => <tr key={k} className={strong ? "strong" : ""}><td>{k}</td><td className="n">{v}</td></tr>)}</tbody></table>
      </div>

      <footer className="doc-sign">{doc.signatures.map((s) => <div key={s}><span />{s}</div>)}</footer>
      <p className="doc-gen">Prepared automatically by asani.io Financials from the posted records.</p>
    </article>
  );
}
