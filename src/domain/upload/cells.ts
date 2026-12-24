/** Reading single cells of an uploaded file: words, amounts, dates. */
export type Bad = (m: string) => void;
export type Cells = Record<string, string>;

export const low = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/** Look a word up in a list of accepted spellings; blank gives the default, anything else is a mistake. */
export const pick = <T,>(v: string, map: Record<string, T>, blank: T | null, bad: Bad, what: string, choices: string): T | null => {
  if (!v) return blank; const k = low(v); if (Object.hasOwn(map, k)) return map[k]; bad(`${what} "${v}" is not one of ${choices}`); return null;
};
export const PROVINCE = { sindh: "sindh", sind: "sindh", punjab: "punjab", kp: "kp", kpk: "kp", "khyber pakhtunkhwa": "kp", balochistan: "balochistan", baluchistan: "balochistan", islamabad: "ict", ict: "ict", "islamabad capital territory": "ict", gb: "gb", "gilgit baltistan": "gb", ajk: "ajk", "azad kashmir": "ajk", "azad jammu and kashmir": "ajk", foreign: "foreign", overseas: "foreign" } as const;
export const PROVINCES = "Sindh, Punjab, KP, Balochistan, Islamabad, GB, AJK or Foreign";
export const YES = { yes: true, y: true, true: true, "1": true, no: false, n: false, false: false, "0": false };
export const TAX = { standard: "standard", "standard rate": "standard", reduced: "reduced", "reduced rate": "reduced", "zero rated": "zero_rated", zero: "zero_rated", exempt: "exempt", "retail price": "retail_price", "third schedule": "retail_price", special: "special_procedure", "special procedure": "special_procedure" } as const;
export const TAXES = "Standard, Reduced, Zero rated, Exempt, Retail price or Special";
export const GOODS = { goods: "goods", good: "goods", product: "goods", service: "service", services: "service" } as const;

/** "Rs 1,250.50" → "1250.50". Reports a mistake when it is not a plain amount. A minus is accepted only when `signed`. */
export function amount(v: string, what: string, bad: Bad, dp = 2, signed = false): string | null {
  let s = v.replace(/^(rs\.?|pkr)\s*/i, "").replace(/,/g, "").trim(); if (!s || s === "-") return null;
  if (signed && /^\(.*\)$/.test(s)) s = `-${s.slice(1, -1)}`;
  if (!new RegExp(`^${signed ? "-?" : ""}\\d{1,14}(\\.\\d{1,${dp}})?$`).test(s)) { bad(`${what} "${v}" must be a plain number${/\.\d+$/.test(s) ? ` with up to ${dp} decimals` : ""}`); return null; }
  return s;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"], p2 = (n: number) => String(n).padStart(2, "0");
const SLASH = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})$/;
/** Excel in some settings writes the month first. One date with a day above 12 settles it for the whole file. */
export function dateOrder(values: string[]): { monthFirst: boolean; unsure: boolean } {
  let dayFirst = false, monthFirst = false, any = false;
  for (const v of values) { const m = SLASH.exec(v); if (!m) continue; any = true; if (Number(m[1]) > 12) dayFirst = true; if (Number(m[2]) > 12) monthFirst = true; }
  return { monthFirst: monthFirst && !dayFirst, unsure: any && !dayFirst && !monthFirst };
}
/** To YYYY-MM-DD, or null when it is not a real date. */
export function readDate(v: string, monthFirst: boolean): string | null {
  const s = v.trim().replace(/[ T]\d{1,2}:\d{2}(:\d{2})?(\s*[ap]m)?$/i, ""); let y = 0, m = 0, d = 0, x: RegExpExecArray | null;
  if ((x = /^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})$/.exec(s))) [y, m, d] = [Number(x[1]), Number(x[2]), Number(x[3])];
  else if ((x = SLASH.exec(s))) [y, m, d] = monthFirst ? [Number(x[3]), Number(x[1]), Number(x[2])] : [Number(x[3]), Number(x[2]), Number(x[1])];
  else if ((x = /^(\d{1,2})[\s/-]?([a-z]{3})[a-z]*[\s,/-]*(\d{4}|\d{2})$/i.exec(s))) [y, m, d] = [Number(x[3]), MONTHS.indexOf(x[2].toLowerCase()) + 1, Number(x[1])];
  if (!y || !m || !d) return null; if (y < 100) y += 2000;
  const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? `${y}-${p2(m)}-${p2(d)}` : null;
}
