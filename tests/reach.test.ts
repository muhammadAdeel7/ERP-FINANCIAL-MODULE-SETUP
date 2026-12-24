import { describe, it, expect } from "vitest";
import { UNREACHABLE, reach } from "@/lib/reach";

describe("a dropped connection", () => {
  it("becomes a message instead of crashing the page", async () => {
    expect(await reach(Promise.reject(new TypeError("Failed to fetch")))).toEqual({ ok: false, error: UNREACHABLE });
  });
  it("leaves results and every other error alone", async () => {
    expect(await reach(Promise.resolve({ ok: true, data: 7 }))).toEqual({ ok: true, data: 7 });
    expect(await reach(Promise.resolve({ ok: false, error: "Not balanced" }))).toEqual({ ok: false, error: "Not balanced" });
    await expect(reach(Promise.reject(new Error("NEXT_REDIRECT")))).rejects.toThrow("NEXT_REDIRECT");
  });
});
