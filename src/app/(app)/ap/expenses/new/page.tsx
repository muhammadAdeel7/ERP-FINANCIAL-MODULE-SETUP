import { AddMany } from "@/components/add-many";
import { getCtx } from "@/lib/session";
import { ClaimForm } from "@/components/claim-form";
import { PageHeader } from "@/components/ui";

export default async function NewClaim() { return (<><PageHeader title="New expense claim" subtitle="One line for each receipt. It is saved as a draft until you submit it." actions={<AddMany kind="claims" />} /><ClaimForm ctx={await getCtx()} /></>); }
