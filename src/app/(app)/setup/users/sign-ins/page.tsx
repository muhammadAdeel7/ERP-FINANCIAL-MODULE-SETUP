import { and, asc, desc, eq, gte, inArray, lt } from "drizzle-orm";
import { auditLog, users } from "@/db/schema";
import { getCtx } from "@/lib/session";
import { forbidden } from "next/navigation";
import { can } from "@/domain/core/permissions";
import { Badge, Card, PageHeader } from "@/components/ui";

const EVENTS: Record<string, [string, "good" | "bad" | "warn" | "neutral"]> = {
  sign_in: ["Signed in", "good"],
  sign_out: ["Signed out", "neutral"],
  sign_in_failed: ["Wrong password", "warn"],
  sign_in_mfa_failed: ["Wrong two-factor code", "warn"],
  sign_in_locked: ["Locked after failed attempts", "bad"],
};
const METHOD: Record<string, string> = { password: "Password", "password+totp": "Password + authenticator", "password+recovery_code": "Password + recovery code" };
const TZ = "Asia/Karachi";

export default async function SignIns({ searchParams }: { searchParams: Promise<{ user?: string; event?: string; from?: string; to?: string }> }) {
  const ctx = await getCtx();
  if (!can(ctx, "users.manage")) forbidden();
  const sp = await searchParams;
  const people = await ctx.db.select({ id: users.id, name: users.name, email: users.email, last: users.lastLoginAt }).from(users)
    .where(eq(users.companyId, ctx.companyId)).orderBy(asc(users.name));
  const to = sp.to ? new Date(`${sp.to}T23:59:59+05:00`) : undefined;
  const rows = await ctx.db.select({ a: auditLog, who: users.name, email: users.email }).from(auditLog).leftJoin(users, eq(users.id, auditLog.entityId))
    .where(and(eq(auditLog.companyId, ctx.companyId), eq(auditLog.entity, "user"),
      sp.event ? eq(auditLog.action, sp.event) : inArray(auditLog.action, Object.keys(EVENTS)),
      sp.user ? eq(auditLog.entityId, Number(sp.user)) : undefined,
      sp.from ? gte(auditLog.at, new Date(`${sp.from}T00:00:00+05:00`)) : undefined, to ? lt(auditLog.at, to) : undefined))
    .orderBy(desc(auditLog.id)).limit(1000);
  const fails = rows.filter(({ a }) => a.action !== "sign_in" && a.action !== "sign_out").length;
  return (<>
    <PageHeader title="Sign-in history" subtitle="Every sign-in, sign-out and failed attempt, with date, time (Pakistan time), method, IP address and browser." />
    <div className="mb-4 grid grid-cols-1 gap-3 md:grid-cols-[1fr_auto]">
      <form className="card flex flex-wrap items-end gap-3 px-4 py-3">
        <label className="text-[12px] text-muted">User<select name="user" defaultValue={sp.user ?? ""} className="select mt-0.5 block !w-48">
          <option value="">Everyone</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label className="text-[12px] text-muted">Event<select name="event" defaultValue={sp.event ?? ""} className="select mt-0.5 block !w-52">
          <option value="">All events</option>{Object.entries(EVENTS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label className="text-[12px] text-muted">From<input type="date" name="from" defaultValue={sp.from} className="input mt-0.5 block !w-40" /></label>
        <label className="text-[12px] text-muted">To<input type="date" name="to" defaultValue={sp.to} className="input mt-0.5 block !w-40" /></label>
        <button className="btn">Show</button>
        {(sp.user || sp.event || sp.from || sp.to) && <a href="?" className="link pb-2 text-[12.5px]">Clear</a>}
      </form>
      <div className="card px-4 py-3 text-[13px]"><div className="text-muted">Shown</div><div className="text-[18px] font-semibold text-navy">{rows.length} events</div>
        <div className={fails ? "text-warn" : "text-muted"}>{fails} failed or locked</div></div>
    </div>
    <Card title="Last sign-in by user">
      <table className="table"><thead><tr><th>User</th><th>Last signed in</th></tr></thead>
        <tbody>{people.map((p) => <tr key={p.id}><td>{p.name} <span className="text-[12px] text-muted">{p.email}</span></td>
          <td>{p.last ? p.last.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: TZ }) : <span className="text-muted">never</span>}</td></tr>)}</tbody></table>
    </Card>
    <Card title="All events" className="mt-4"><div className="overflow-x-auto"><table className="table">
      <thead><tr><th>Date</th><th>Time</th><th>User</th><th>Event</th><th>Method</th><th>IP address</th><th>Browser</th></tr></thead>
      <tbody>{rows.length === 0 ? <tr><td colSpan={7} className="py-6 text-center text-muted">No sign-in events for this filter.</td></tr> : rows.map(({ a, who, email }) => {
        const v = (a.newValues ?? {}) as { method?: string; ip?: string; device?: string };
        const [label, tone] = EVENTS[a.action] ?? [a.action, "neutral"];
        return <tr key={a.id}>
          <td className="whitespace-nowrap">{a.at.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: TZ })}</td>
          <td className="whitespace-nowrap tabular-nums">{a.at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: TZ })}</td>
          <td>{who ?? "Unknown"}<div className="text-[12px] text-muted">{email}</div></td>
          <td><Badge tone={tone}>{label}</Badge></td>
          <td>{v.method ? METHOD[v.method] ?? v.method : <span className="text-muted">—</span>}</td>
          <td className="code">{v.ip ? (["::1", "127.0.0.1", "local"].includes(v.ip) ? "this computer" : v.ip) : <span className="text-muted">not recorded</span>}</td>
          <td>{v.device ?? <span className="text-muted">—</span>}</td>
        </tr>;
      })}</tbody></table></div></Card>
  </>);
}
