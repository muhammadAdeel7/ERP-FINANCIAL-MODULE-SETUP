import { getCtx } from "@/lib/session";
import { IMPORT_COLUMNS } from "@/domain/gl/import";
import { importJournalsAction } from "@/app/enterprise-actions";
import { ImportForm } from "@/components/fields";
import { Card, PageHeader } from "@/components/ui";

export default async function ImportJournals() {
  await getCtx();
  return (<>
    <PageHeader title="Import journals" subtitle="Bring in many journals at once from Excel. They are saved as drafts and go through approval like any other." />
    <Card title="Choose a CSV file, or copy the rows in Excel and paste them"><ImportForm action={importJournalsAction} submitLabel="Check and import" noun="journal(s) as drafts" placeholder={`${IMPORT_COLUMNS.join(",")}\n1,2026-12-31,December rent accrual,6100,150000,,FIN,KHI,Head office\n1,2026-12-31,,2020,,150000,,,`} /></Card>
    <Card className="mt-4" title="Columns, in this order"><table className="table"><tbody>{[["Journal", "Any number or name. Rows with the same value make one journal."], ["Date", "Year-month-day, for example 2026-12-31. The same on every row of a journal."], ["Description", "Taken from the first row of each journal."], ["Account", "Account code. Receivables, payables and goods received are posted by their own documents, not here."], ["Debit, Credit", "One of them on each row."], ["Department, Location, Line note", "Optional. Use the codes."]].map(([a, b]) => <tr key={a}><td className="font-medium">{a}</td><td>{b}</td></tr>)}</tbody></table></Card>
    <p className="mt-3 text-[12.5px] text-muted">If any row is wrong, nothing is saved and the rows to fix are listed.</p>
  </>);
}
