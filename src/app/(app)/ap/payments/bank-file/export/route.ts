import { getCtx } from "@/lib/session";
import { csvResponse } from "@/lib/csv";
import { isDate } from "@/domain/core/dates";
import { bankFile } from "@/domain/cm/treasury";

export async function GET(req: Request) {
  const ctx = await getCtx(), q = new URL(req.url).searchParams, from = q.get("from"), to = q.get("to"); if (!isDate(from) || !isDate(to)) return new Response("Choose the dates.", { status: 400 });
  return csvResponse((await bankFile(ctx, Number(q.get("bank")) || 0, from, to)).ready, `bank-payments-${from}-${to}`);
}
