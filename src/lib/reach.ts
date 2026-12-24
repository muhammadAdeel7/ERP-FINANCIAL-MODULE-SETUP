import type { ActionResult } from "./run-action";

export const UNREACHABLE = "Could not reach the server, so this may not have been saved. What you typed is still here. Wait a moment and try again.";

/**
 * Wait for a server action. If the connection drops, return a message like any other refusal: thrown inside a
 * transition, it would replace the whole page and lose what was typed. Browsers report a failed request as a
 * TypeError; everything else (such as the redirect to sign-in) is passed on.
 */
export async function reach<T>(call: Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  try { return await call; } catch (e) {
    if (e instanceof TypeError) return { ok: false, error: UNREACHABLE };
    throw e;
  }
}
