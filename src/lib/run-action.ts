import "server-only";
import { unstable_rethrow } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getCtx } from "@/lib/session";
import { DomainError } from "@/domain/core/errors";

export type ActionResult<T = unknown> = { ok: true; data: T } | { ok: false; error: string };

/** Run a service as the signed-in user; business-rule errors come back as a message. */
export async function run<T>(fn: (ctx: Awaited<ReturnType<typeof getCtx>>) => Promise<T>, opts: { refresh?: boolean; setup?: boolean } = {}): Promise<ActionResult<T>> {
  try {
    const ctx = await getCtx(opts.setup ? "setup" : "page");
    const data = await fn(ctx);
    if (opts.refresh !== false) revalidatePath("/", "layout");
    return { ok: true, data };
  } catch (e) {
    unstable_rethrow(e); // let sign-in redirects through
    if (e instanceof DomainError) return { ok: false, error: e.message };
    console.error(e);
    return { ok: false, error: "Something went wrong. The error has been logged on the server." };
  }
}
