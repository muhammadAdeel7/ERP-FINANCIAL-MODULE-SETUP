import { getCtx } from "@/lib/session";
import { myNotifications } from "@/domain/notifications";

/** The bell asks for this while a page stays open. */
export async function GET() {
  return Response.json(await myNotifications(await getCtx()), { headers: { "Cache-Control": "no-store" } });
}
