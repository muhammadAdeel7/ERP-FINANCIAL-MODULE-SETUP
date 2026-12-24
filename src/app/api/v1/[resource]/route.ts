/** Access for other systems, by key (src/domain/api.ts). There is no sign-in cookie here, so other websites cannot use a visitor's session. */
import { getDb } from "@/db/client";
import { canOpen } from "@/lib/responsibilities";
import { handle } from "@/domain/api";

const MAX_BODY = 2 * 1024 * 1024;
async function serve(req: Request, { params }: { params: Promise<{ resource: string }> }) {
  const url = new URL(req.url), { resource } = await params;
  try {
    if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY) return Response.json({ error: "Send at most 2 MB at a time." }, { status: 413 });
    const r = await handle(await getDb(), { method: req.method, resource, query: url.searchParams, authorization: req.headers.get("authorization"), body: async () => { const t = await req.text(); return t.length > MAX_BODY ? null : JSON.parse(t); } }, canOpen);
    return Response.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });
  } catch (e) { console.error(e); return Response.json({ error: "Something went wrong." }, { status: 500 }); }
}
export const GET = serve, POST = serve;
