import { AddMany } from "@/components/add-many";
import { getCtx } from "@/lib/session";
import { formLookups } from "@/lib/lookups";
import { PageHeader } from "@/components/ui";
import { PartyForm } from "../form";

export default async function NewParty({ searchParams }: { searchParams: Promise<{ type?: string }> }) {
  const { type } = await searchParams;
  const lk = await formLookups(await getCtx());
  return (<>
    <PageHeader title={`New ${type ?? "customer / vendor"}`} subtitle="Changes are recorded in the audit log with old and new values." actions={<AddMany kind={type === "vendor" ? "suppliers" : "customers"} />} />
    <PartyForm wht={lk.wht} initial={{ code: "", legalName: "", isCustomer: type !== "vendor", isVendor: type === "vendor", registrationType: "company", province: "sindh", isSalesTaxRegistered: false, atlStatus: "unknown", isNonResident: false, onSimulatedInvoiceRegister: false, paymentTermsDays: 30 }} />
  </>);
}
