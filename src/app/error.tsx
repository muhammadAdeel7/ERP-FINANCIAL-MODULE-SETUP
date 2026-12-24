"use client";
import { useEffect } from "react";

/** Shown in place of a page that failed to load. */
export default function PageError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => { console.error(error); }, [error]);
  return (
    <div className="mx-auto max-w-md px-6 py-20 text-center">
      <h1 className="text-[22px] font-semibold tracking-tight text-navy">This page could not be loaded</h1>
      <p className="mt-2 text-[13.5px] text-muted">The server may be restarting, or the connection dropped. Wait a moment and try again.</p>
      <button type="button" onClick={() => retry()} className="mt-5 rounded-full bg-[#24477a] px-5 py-2.5 text-[13.5px] font-semibold text-white transition-colors duration-200 hover:bg-[#1b3966]">Try again</button>
    </div>
  );
}
