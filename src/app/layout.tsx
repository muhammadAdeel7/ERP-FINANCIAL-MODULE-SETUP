import type { Metadata } from "next";
import "./globals.css";


export const metadata: Metadata = { title: "asani.io Financials", description: "General ledger, receivables, payables, fixed assets, cash management and Pakistan tax compliance" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="light" suppressHydrationWarning>
      {/* Applies the saved day or night choice before anything is painted, so the page never flashes white. */}
      <head><script dangerouslySetInnerHTML={{ __html: `try{if(localStorage.getItem("erp_theme")==="dark")document.documentElement.dataset.theme="dark"}catch(e){}` }} /></head>
      {/* Browser extensions such as Grammarly add attributes to <body> before React loads. This ignores
          differences on <body> itself only; mismatches inside the pages are still reported. */}
      <body suppressHydrationWarning>{children}</body>
    </html>
  );
}
