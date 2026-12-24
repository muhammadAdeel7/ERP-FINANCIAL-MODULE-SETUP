"use client";
/** The + beside a page's title: opens a panel at the side to upload many of what the page is about. */
import { useId, useRef, useState } from "react";
import { Icon } from "./icons";
import { PastUploads, type PastUpload } from "./past-uploads";
import { UploadForm, type KindOption } from "./upload-form";

export function UploadPanel({ kinds, past }: { kinds: KindOption[]; past: PastUpload[] }) {
  const ref = useRef<HTMLDialogElement>(null), id = useId(), [open, setOpen] = useState(false), one = kinds.length === 1 ? kinds[0].def : null, title = `Upload ${one ? one.label.toLowerCase() : "data"}`;
  return (<>
    <button type="button" title={title} aria-label={title} aria-haspopup="dialog" onClick={() => { setOpen(true); ref.current?.showModal(); }}
      className="grid size-9 shrink-0 place-items-center rounded-full bg-[#24477a] text-white shadow-sm transition duration-200 hover:scale-105 hover:bg-[#1b3966]"><svg aria-hidden width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M9 3v12M3 9h12" /></svg></button>
    <dialog ref={ref} aria-labelledby={id} onClose={() => setOpen(false)} onClick={(e) => { if ((e.target as HTMLElement).closest("a")) ref.current?.close(); }}
      className="m-0 ml-auto h-dvh max-h-none w-[min(780px,100vw)] max-w-none translate-x-0 overflow-y-auto bg-paper sm:rounded-l-3xl text-left shadow-2xl transition-transform duration-300 ease-out backdrop:bg-[#0f2038]/40 starting:open:translate-x-full motion-reduce:transition-none">
      <div className="sticky top-0 z-10 flex items-center justify-between gap-3 bg-[#24477a] px-6 py-4 text-white">
        <h2 id={id} className="text-[17px] font-semibold">{title}</h2>
        <button type="button" aria-label="Close" onClick={() => ref.current?.close()} className="grid size-8 place-items-center rounded-full transition-colors duration-200 hover:bg-white/15"><Icon name="close" size={18} /></button>
      </div>
      <div className="space-y-4 p-3 sm:p-5">{open && <><UploadForm kinds={kinds} initial={kinds[0].key} narrow />{past.length > 0 && <PastUploads rows={past} narrow />}</>}</div>
    </dialog>
  </>);
}
