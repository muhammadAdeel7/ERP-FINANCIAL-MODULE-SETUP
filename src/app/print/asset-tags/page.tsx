import QRCode from "qrcode";
import { getCtx } from "@/lib/session";
import { listAssets } from "@/domain/fa/assets";
import { PrintBar } from "../bar";

export const metadata = { title: "Asset tags" };
/** Stickers with a QR code holding the asset's own number, for tagging and stock-takes. */
export default async function AssetTags() {
  const ctx = await getCtx(), rows = (await listAssets(ctx)).filter(({ a }) => a.status !== "retired").slice(0, 500), codes = await Promise.all(rows.map(({ a }) => QRCode.toString(a.tagNo || a.number, { type: "svg", margin: 0 })));
  return (<>
    <PrintBar label={`Asset tags (${rows.length})`} back="/fa/assets" />
    <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8, padding: 24, background: "#fff" }}>{rows.map(({ a }, i) => <div key={a.id} style={{ display: "flex", gap: 10, border: "1px solid #cbd5e1", borderRadius: 6, padding: 10, breakInside: "avoid" }}>
      <div style={{ width: 64, height: 64, flexShrink: 0 }} dangerouslySetInnerHTML={{ __html: codes[i] }} /><div style={{ fontSize: 11, lineHeight: 1.4 }}><b>{a.tagNo || a.number}</b><div>{a.description}</div><div style={{ color: "#64748b" }}>{ctx.company.legalName}</div></div></div>)}</div>
  </>);
}
