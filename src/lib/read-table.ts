/** Read a CSV file, or rows pasted from Excel. Used by the browser (to show the columns) and the server (to check them). */

/** The separator that appears most in the first line: comma, tab (pasted from Excel) or semicolon (some regional settings). */
function separator(text: string): string {
  const n = { ",": 0, "\t": 0, ";": 0 }; let q = false;
  for (const c of text) { if (c === '"') q = !q; else if (!q && (c === "\n" || c === "\r")) break; else if (!q && c in n) n[c as ","]++; }
  return n["\t"] ? "\t" : n[";"] > n[","] ? ";" : ",";
}

/** Every row, blank ones included, so that index + 1 is the row number Excel shows. Quoted cells may hold separators and line breaks. */
export function parseTable(input: string): string[][] {
  const text = input.replace(/^\uFEFF/, ""), sep = separator(text.trimStart()), rows: string[][] = [];
  let row: string[] = [], cur = "", q = false;
  const cell = () => { row.push(cur.replace(/\u00a0/g, " ").trim()); cur = ""; }, end = () => { cell(); rows.push(row); row = []; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c !== '"') cur += c; else if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; }
    else if (c === '"' && !cur.trim()) { q = true; cur = ""; }
    else if (c === sep) cell();
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; end(); }
    else cur += c;
  }
  if (cur || row.length) end();
  return rows;
}

/** The heading row (the first that is not blank) and the filled rows under it, each with its Excel row number. */
export function readTable(text: string): { head: string[]; rows: { n: number; c: string[] }[] } {
  const all = parseTable(text).map((c, i) => ({ n: i + 1, c })).filter((r) => r.c.some(Boolean));
  return { head: all[0]?.c ?? [], rows: all.slice(1) };
}
