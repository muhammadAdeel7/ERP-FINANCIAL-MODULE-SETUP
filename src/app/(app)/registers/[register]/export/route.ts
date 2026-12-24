import { getCtx } from "@/lib/session";
import { csvResponse } from "@/lib/csv";
import { REGISTERS, isRegister, listRecords, recordNames } from "@/domain/registers";

export async function GET(_req: Request, { params }: { params: Promise<{ register: string }> }) {
  const { register } = await params, ctx = await getCtx(); if (!isRegister(register)) return new Response("Register not found", { status: 404 });
  const def = REGISTERS[register], [rows, names] = await Promise.all([listRecords(ctx, register), recordNames(ctx)]);
  return csvResponse(rows.map(({ r, by }) => ({ [def.titleLabel ?? "Name"]: r.title, ...Object.fromEntries(def.fields.map((f) => [f.label, names.show(f, r.data[f.key])])), ...(def.amountLabel ? { [def.amountLabel]: r.amount } : {}), ...(def.dueLabel ? { [def.dueLabel]: r.dueDate } : {}), Status: r.status, ...(def.approve ? { Approved: r.approvedBy ? "Yes" : "No" } : {}), "Entered by": by })), register);
}
