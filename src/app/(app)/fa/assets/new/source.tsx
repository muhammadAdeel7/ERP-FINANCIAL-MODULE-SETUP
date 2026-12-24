"use client";
import { useState } from "react";
import { Field } from "@/components/ui";

type Opt = { id: number; label: string };

/** "How was this asset bought?" — a supplier invoice typed in here (default) or no invoice (offset account). */
export function AssetSource({ vendors, offsets, defaultOffset, today }: { vendors: Opt[]; offsets: Opt[]; defaultOffset?: number; today: string }) {
  const [source, setSource] = useState<"invoice" | "other">("invoice");
  const [taxMode, setTaxMode] = useState<"auto" | "manual">("auto");
  return (
    <fieldset className="mt-5 border-t border-line pt-4">
      <legend className="sr-only">How the asset was acquired</legend>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <span className="text-[13px] font-semibold text-navy">How was it acquired?</span>
        <div role="radiogroup" aria-label="How was it acquired?" className="seg">
          <button type="button" role="radio" aria-checked={source === "invoice"} className={source === "invoice" ? "on" : ""} onClick={() => setSource("invoice")}>Bought on a supplier invoice</button>
          <button type="button" role="radio" aria-checked={source === "other"} className={source === "other" ? "on" : ""} onClick={() => setSource("other")}>No invoice</button>
        </div>
        <input type="hidden" name="source" value={source} />
      </div>
      {source === "invoice" ? (
        <>
          <p className="mb-3 max-w-3xl text-[12.5px] text-muted">Type the invoice in here. It is booked in Payables at the same time, so the supplier can be paid from there and any creditable input tax is claimed.</p>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <Field label="Supplier"><select name="vendorId" required className="select" defaultValue=""><option value="" disabled>Select supplier…</option>{vendors.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}</select></Field>
            <Field label="Supplier's invoice no."><input name="invoiceNo" required className="input" /></Field>
            <Field label="Invoice date"><input name="invoiceDate" type="date" required defaultValue={today} className="input" /></Field>
            <Field label="Amount before tax (PKR)"><input name="amount" required inputMode="decimal" className="input num" /></Field>
            <Field label="Supplier's FBR invoice no."><input name="fbrInvoiceNo" className="input" placeholder="Needed to claim input tax" /></Field>
            <div><span className="label">Sales tax</span>
              <div role="radiogroup" aria-label="Sales tax" className="seg">
                <button type="button" role="radio" aria-checked={taxMode === "auto"} className={taxMode === "auto" ? "on" : ""} onClick={() => setTaxMode("auto")}>Automatic</button>
                <button type="button" role="radio" aria-checked={taxMode === "manual"} className={taxMode === "manual" ? "on" : ""} onClick={() => setTaxMode("manual")}>Enter manually</button>
              </div>
              <input type="hidden" name="taxMode" value={taxMode} />
            </div>
            {taxMode === "manual" && <>
              <Field label="Sales tax on the invoice (PKR)"><input name="manualTax" required inputMode="decimal" className="input num" /></Field>
              <Field label="Reason for entering tax by hand" className="md:col-span-2"><input name="manualTaxReason" required minLength={5} className="input" /></Field>
            </>}
          </div>
          {taxMode === "auto" && <p className="mt-2 text-[12px] text-muted">Tax is worked out from the supplier&apos;s registration and ATL status. Tax that cannot be claimed is added to the asset&apos;s cost.</p>}
        </>
      ) : (
        <>
          <p className="mb-3 max-w-3xl text-[12.5px] text-muted">For opening balances, transfers or assets built in-house. The cost is posted against the account you choose.</p>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <Field label="Cost (PKR)"><input name="cost" required inputMode="decimal" className="input num" /></Field>
            <Field label="Post against (credit)"><select name="offsetAccountId" required defaultValue={defaultOffset} className="select">{offsets.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</select></Field>
            <Field label="Reference (optional)"><input name="reference" className="input" placeholder="e.g. transfer note or opening register" /></Field>
          </div>
        </>
      )}
    </fieldset>
  );
}
