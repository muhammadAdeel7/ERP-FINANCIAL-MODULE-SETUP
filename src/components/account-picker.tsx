"use client";
/** Account field you can type into: finds accounts by name or code as you type. */
import { useEffect, useId, useMemo, useRef, useState } from "react";

export type PickAccount = { id: number; code: string; name: string };

export function AccountPicker({ accounts, value, onChange, placeholder = "Type an account name or code…" }: {
  accounts: PickAccount[]; value: string; onChange: (id: string) => void; placeholder?: string;
}) {
  const listId = useId();
  const selected = accounts.find((a) => String(a.id) === value);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  // The list floats above the page (fixed position), so a scrolling table cannot cut it off.
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null);
  useEffect(() => {
    if (!open) return;
    const place = () => { const r = input.current?.getBoundingClientRect(); if (r) setPos({ top: r.bottom + 4, left: r.left, width: Math.max(r.width, 320) }); };
    place();
    window.addEventListener("scroll", place, true); window.addEventListener("resize", place);
    return () => { window.removeEventListener("scroll", place, true); window.removeEventListener("resize", place); };
  }, [open]);

  const matches = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return accounts.slice(0, 60);
    return accounts.filter((a) => { const t = `${a.code} ${a.name}`.toLowerCase(); return words.every((w) => t.includes(w)); })
      .sort((a, b) => Number(!a.code.startsWith(query)) - Number(!b.code.startsWith(query)) || Number(!a.name.toLowerCase().startsWith(words[0])) - Number(!b.name.toLowerCase().startsWith(words[0])))
      .slice(0, 60);
  }, [accounts, query]);

  useEffect(() => {
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const pick = (a: PickAccount) => { onChange(String(a.id)); setQuery(""); setOpen(false); };

  return (
    <div ref={box} className="relative">
      <input ref={input} role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list" className="input"
        placeholder={placeholder} value={open ? query : selected ? `${selected.code} · ${selected.name}` : ""}
        onFocus={() => { setOpen(true); setQuery(""); setActive(0); }}
        onChange={(e) => { setQuery(e.target.value); setOpen(true); setActive(0); }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setActive((i) => Math.min(i + 1, matches.length - 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
          else if (e.key === "Enter" && open && matches[active]) { e.preventDefault(); pick(matches[active]); }
          else if (e.key === "Escape") setOpen(false);
        }} />
      {open && pos && (
        <ul id={listId} role="listbox" style={{ position: "fixed", top: pos.top, left: pos.left, width: pos.width }}
          className="z-50 max-h-64 overflow-auto rounded-lg border border-line bg-panel p-1 shadow-lg">
          {matches.length === 0 ? <li className="px-3 py-2 text-[13px] text-muted">No account matches “{query}”.</li>
            : matches.map((a, i) => (
              <li key={a.id} role="option" aria-selected={i === active} onMouseDown={(e) => { e.preventDefault(); pick(a); }} onMouseEnter={() => setActive(i)}
                className={`flex cursor-pointer gap-2 rounded-md px-2.5 py-1.5 text-[13px] ${i === active ? "bg-brand-soft text-navy" : ""}`}>
                <span className="code w-12 shrink-0 text-muted">{a.code}</span><span>{a.name}</span>
              </li>))}
        </ul>)}
    </div>
  );
}
