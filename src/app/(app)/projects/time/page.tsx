import { AddMany } from "@/components/add-many";
import { asc, eq } from "drizzle-orm";
import { projectTasks, projects } from "@/db/schema";
import { getCtx } from "@/lib/session";
import { formLookups, today } from "@/lib/lookups";
import { can } from "@/domain/core/permissions";
import { listTime } from "@/domain/projects";
import { decideTimeAction, enterTimeAction } from "@/app/module-actions";
import { ActionButton } from "@/components/client";
import { FormCard, Inp, Sel, Tbl, opts } from "@/components/kit";
import { Card, PageHeader, Status, fmtDate } from "@/components/ui";

export default async function Timesheets() {
  const ctx = await getCtx(), [rows, lk, tasks] = await Promise.all([listTime(ctx), formLookups(ctx), ctx.db.select({ id: projectTasks.id, name: projectTasks.name, code: projects.code }).from(projectTasks).innerJoin(projects, eq(projects.id, projectTasks.projectId)).where(eq(projects.companyId, ctx.companyId)).orderBy(asc(projects.code))]);
  return (<>
    <PageHeader title="Timesheets" subtitle="Hours worked on projects. Someone else approves them. Their cost is shown beside the project; the pay itself is posted by payroll." actions={<AddMany kind="timesheets" />} />
    {can(ctx, "timesheet.enter") && <FormCard className="mb-4" title="Enter time" action={enterTimeAction} submit="Send for approval" reset><Sel name="projectId" label="Project" required options={opts(lk.projects)} /><Sel name="taskId" label="Task (optional)" options={opts(tasks)} /><Inp name="workDate" label="Date" type="date" value={today()} required /><Inp name="person" label="Who" value={ctx.user.name} required /><Inp name="hours" label="Hours" type="amount" required /><Inp name="costRate" label="Cost for an hour" type="amount" /><Sel name="billable" label="Billable" options={[{ value: "yes", label: "Yes" }, { value: "no", label: "No" }]} blank={null} value="yes" /><Inp name="note" label="What was done" /></FormCard>}
    <Card><Tbl head={["Date", "Who", "Project", "Task", "What", "#Hours", "Billable", "Status", ""]} empty="No time entered yet." rows={rows.map(({ t, project, task }) => [fmtDate(t.workDate), t.person, project, task ?? "", t.note ?? "", Number(t.hours), t.billable ? "Yes" : "No", <Status key="s" value={t.status} />, t.status === "submitted" && can(ctx, "project.approve") && t.createdBy !== ctx.userId ? <span key="a" className="flex justify-end gap-2"><ActionButton variant="primary" action={decideTimeAction.bind(null, t.id, true)}>Approve</ActionButton><ActionButton action={decideTimeAction.bind(null, t.id, false)}>Reject</ActionButton></span> : ""])} /></Card>
  </>);
}
