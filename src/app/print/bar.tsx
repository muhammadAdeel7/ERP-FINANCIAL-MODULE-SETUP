"use client";
export function PrintBar({ label, back }: { label: string; back: string }) {
  return (
    <div className="print-bar">
      <span className="flex-1 font-semibold">{label}</span>
      <button type="button" onClick={() => window.print()}>Print or save as PDF</button>
      <a className="ghost" href={back}>Back</a>
    </div>
  );
}
