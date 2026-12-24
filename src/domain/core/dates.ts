/** Calendar arithmetic on ISO dates (YYYY-MM-DD). */
const p2 = (n: number) => String(n).padStart(2, "0");
export const isDate = (d: unknown): d is string => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) && new Date(d + "T00:00:00Z").toISOString().slice(0, 10) === d;
export const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
export const monthEnd = (date: string) => { const [y, m] = date.split("-").map(Number); return `${y}-${p2(m)}-${p2(daysInMonth(y, m))}`; };
/** Same day n months later, clamped to short months (31 Jan + 1 month = 28 Feb). */
export function addMonths(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1)), ty = t.getUTCFullYear(), tm = t.getUTCMonth() + 1;
  return `${ty}-${p2(tm)}-${p2(Math.min(d, daysInMonth(ty, tm)))}`;
}
export const plusDays = (date: string, n: number) => new Date(Date.parse(date + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
