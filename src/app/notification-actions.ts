"use server";
import { run } from "@/lib/run-action";
import { markRead } from "@/domain/notifications";

/** One message, or every message when no id is given. The service touches only the signed-in person's own. */
export async function markReadAction(id?: number) {
  return run((c) => markRead(c, id === undefined ? undefined : Number(id)), { refresh: false });
}
