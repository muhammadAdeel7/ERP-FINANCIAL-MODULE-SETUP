/** Everything that can be uploaded: the kinds with fixed columns, and one for each register. Server only (registers read the database). */
import { canOpen } from "@/lib/responsibilities";
import type { Ctx } from "../core/context";
import { can } from "../core/permissions";
import { REGISTERS, type RegField, type Register } from "../registers";
import { UPLOAD_KINDS, type UploadColumn, type UploadKind } from "./kinds";

const REG = "reg:";
export const registerOfKind = (key: string) => (key.startsWith(REG) && Object.hasOwn(REGISTERS, key.slice(REG.length)) ? key.slice(REG.length) : null);

const HINT: Partial<Record<NonNullable<RegField["type"]>, string>> = { date: "Like 2026-12-31 or 31/12/2026", customer: "Customer code or exact name", supplier: "Supplier code or exact name", bank: "Bank account name, IBAN or account code", asset: "Asset number, tag or exact name", user: "The person's name or email here" };
function registerKind(key: string, r: Register): UploadKind {
  const col = (f: RegField): UploadColumn => ({ key: `f_${f.key}`, label: f.label, required: f.required, example: f.options?.[0] ?? "", ...(f.type === "date" || f.type === "number" ? { type: f.type } : {}), options: f.options, hint: f.options ? f.options.join(", ") : f.type && HINT[f.type] });
  return {
    area: "Registers", label: r.title, one: r.one, many: "entries", perm: "register.edit", list: `/registers/${key}`, max: 2000, note: `${r.subtitle}${r.approve ? " Each entry waits for approval." : ""}`,
    columns: [
      { key: "title", label: r.titleLabel ?? "Name", required: true, example: "EXAMPLE", also: ["title", "name", "description"] },
      ...(r.dueLabel ? [{ key: "due", label: r.dueLabel, example: "2026-12-31", type: "date" as const, hint: HINT.date, also: ["date", "due date", "due"] }] : []), ...(r.amountLabel ? [{ key: "amount", label: r.amountLabel, example: "", also: ["amount"] }] : []),
      { key: "status", label: "Status", example: r.statuses[0], options: r.statuses, hint: `${r.statuses.join(", ")}. Blank means ${r.statuses[0]}` }, ...r.fields.map(col),
    ],
  };
}

export function kindDef(key: unknown): UploadKind | null {
  if (typeof key !== "string") return null; if (Object.hasOwn(UPLOAD_KINDS, key)) return UPLOAD_KINDS[key as keyof typeof UPLOAD_KINDS];
  const r = registerOfKind(key); return r ? registerKind(r, REGISTERS[r]) : null;
}
/** Whether this person may add these records: their role allows it, and the screen they belong to is in their responsibilities. */
export function mayUpload(ctx: Pick<Ctx, "role">, def: UploadKind): boolean {
  const mine = (ctx as { responsibilities?: string[] }).responsibilities;
  return can(ctx, def.perm) && (!mine || canOpen(def.list.split("?")[0], mine, ctx.role));
}
export const kindsFor = (ctx: Pick<Ctx, "role">) => [...Object.keys(UPLOAD_KINDS), ...Object.keys(REGISTERS).map((r) => REG + r)].map((key) => ({ key, def: kindDef(key)! })).filter((k) => mayUpload(ctx, k.def));
