"use client";
/**
 * Phones: a wide table reads as one card per row, each value under its column's name (styles: globals.css, "Phones").
 * This only marks the cells with what the styles need. Narrow tables fit as they are, and very wide ones
 * (a column per month, say) scroll sideways inside their own box.
 */
import { useEffect } from "react";

const mark = (el: HTMLElement, name: string, value: string | null) => {
  if (value === null) { if (el.hasAttribute(name)) el.removeAttribute(name); } else if (el.getAttribute(name) !== value) el.setAttribute(name, value);
};

function label(table: HTMLTableElement) {
  const head = table.tHead?.rows, cells = head?.length === 1 ? [...head[0].cells] : [];
  const fits = cells.length >= 4 && cells.length <= 12 && cells.every((c) => c.colSpan === 1);
  table.classList.toggle("stack", fits);
  if (!fits) return;
  const names = cells.map((c) => c.textContent?.trim() ?? "");
  for (const row of [...table.tBodies, ...(table.tFoot ? [table.tFoot] : [])].flatMap((b) => [...b.rows])) {
    let at = 0;
    for (const cell of row.cells) {
      const i = at; at += cell.colSpan;
      const text = cell.textContent?.trim() ?? "", field = !!cell.querySelector("input, select, textarea"), control = field || !!cell.querySelector("a, button, img, svg");
      const title = i === 0 && !field && !!text, spans = cell.colSpan > 1;
      mark(cell, "data-blank", !control && (text === "" || text === "—") ? "" : null);
      mark(cell, "data-title", title ? "" : null);
      mark(cell, "data-label", !title && !spans && names[i] ? names[i] : null);
      mark(cell, "data-wide", title || spans || !names[i] || (!field && text.length > 26) || (field && (i === 0 || !!cell.querySelector("[role=combobox]"))) ? "" : null);
    }
  }
}

export function PhoneTables() {
  useEffect(() => {
    const main = document.querySelector("main"), phone = matchMedia("(max-width: 767px)"); if (!main) return;
    let due = 0;
    const run = () => { due = 0; if (phone.matches) main.querySelectorAll<HTMLTableElement>("table.table").forEach(label); };
    const soon = () => { if (!due) due = window.setTimeout(run, 0); };
    const seen = new MutationObserver(soon);
    seen.observe(main, { childList: true, subtree: true, characterData: true }); phone.addEventListener("change", soon); run();
    return () => { seen.disconnect(); phone.removeEventListener("change", soon); clearTimeout(due); };
  }, []);
  return null;
}
