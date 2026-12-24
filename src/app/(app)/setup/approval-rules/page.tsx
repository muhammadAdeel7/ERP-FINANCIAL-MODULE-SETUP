import { and, asc, eq, inArray } from "drizzle-orm";
import { users } from "@/db/schema";
import { getCtx } from "@/lib/session";
import { formLookups } from "@/lib/lookups";
import { DOCUMENTS, listRules, type Doc } from "@/domain/workflow";
import { removeRuleAction, saveRuleAction } from "@/app/module-actions";
import { ActionButton } from "@/components/client";
import { FormCard, Inp, Sel, Tbl, opts } from "@/components/kit";
import { Card, Money, PageHeader } from "@/components/ui";

export default async function ApprovalRules() {
  const ctx = await getCtx(), [rules, lk, people] = await Promise.all([listRules(ctx), formLookups(ctx), ctx.db.select({ id: users.id, name: users.name }).from(users).where(and(eq(users.companyId, ctx.companyId), eq(users.isActive, true), inArray(users.role, ["admin", "approver"]))).orderBy(asc(users.name))]);
  return (<>
    <PageHeader title="Approval rules" subtitle="Ask for more than one signature on larger documents, and limit how much each person may approve. With no rules, one approver is enough." />
    <Card><Tbl head={["For", "Rule", "Who", "Department", "#From or up to (Rs)", "#Days allowed", ""]} empty="No rules: one approver signs everything." rows={rules.map(({ r, user, department }) => [DOCUMENTS[r.document as Doc], r.kind === "level" ? `Signature ${r.level}` : "Personal limit", user ?? "Any approver", department ?? "All", <Money key="a" value={r.amount} />, r.slaDays ?? "", <ActionButton key="d" variant="danger" action={removeRuleAction.bind(null, r.id)} confirm="Remove this rule?">Remove</ActionButton>])} /></Card>
    <FormCard id={String(rules.length)} title="Add a rule" action={saveRuleAction} note="Signature: needed when the document is this amount or more. Personal limit: the most that person may approve. For two signatures on payments above Rs 500,000, add signature 1 from 0 and signature 2 from 500,000.">
      <Sel name="document" label="For" required options={Object.entries(DOCUMENTS).map(([value, label]) => ({ value, label }))} /><Sel name="kind" label="Rule" blank={null} value="level" options={[{ value: "level", label: "Signature needed" }, { value: "limit", label: "Personal limit" }]} /><Inp name="level" label="Signature number" type="amount" value="1" /><Inp name="amount" label="Amount (Rs)" type="amount" required />
      <Sel name="userId" label="Who" options={opts(people)} blank="Any approver" /><Sel name="departmentId" label="Department" options={opts(lk.departments)} blank="All" /><Inp name="slaDays" label="Days allowed to sign" type="amount" /></FormCard>
  </>);
}
