import Link from "next/link";
import { CHAPTERS, GUIDES, chapterOf } from "@/lib/guides";
import { getCtx } from "@/lib/session";
import { canOpen } from "@/lib/responsibilities";
import { PageHeader } from "@/components/ui";

const slug = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export default async function GuideBook() {
  const ctx = await getCtx();
  const mine = GUIDES.filter((g) => canOpen(g.path, ctx.responsibilities, ctx.role));
  const chapters = CHAPTERS.map((c, i) => ({ ...c, n: 0, guides: mine.filter((g) => chapterOf(g) === i) })).filter((c) => c.guides.length)
    .map((c, i) => ({ ...c, n: i + 1 }));
  return (<>
    <PageHeader title="Guide book" subtitle="How to do each task in asani.io Financials, step by step. Only the parts you have access to are shown." />
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[240px_1fr]">
      <nav aria-label="Contents" className="lg:sticky lg:top-6 lg:self-start">
        <div className="card p-4">
          <h2 className="mb-2 text-[13px] font-semibold text-navy">Contents</h2>
          <ol className="space-y-2 text-[13px]">
            {chapters.map((c) => (
              <li key={c.title}>
                <a className="font-semibold text-ink hover:text-brand" href={`#${slug(c.title)}`}>{c.n}. {c.title}</a>
                <ol className="mt-1 space-y-0.5 border-l border-line pl-3">
                  {c.guides.map((g, j) => <li key={g.title}><a className="text-muted hover:text-brand" href={`#${slug(g.title)}`}>{c.n}.{j + 1} {g.title}</a></li>)}
                </ol>
              </li>))}
          </ol>
        </div>
      </nav>
      <div className="min-w-0 space-y-8">
        {chapters.map((c) => (
          <section key={c.title} id={slug(c.title)} className="scroll-mt-6">
            <h2 className="text-[18px] font-semibold text-navy">{c.n}. {c.title}</h2>
            <p className="mb-3 text-[13px] text-muted">{c.intro}</p>
            <div className="space-y-3">
              {c.guides.map((g, j) => (
                <article key={g.title} id={slug(g.title)} className="card scroll-mt-6 p-4">
                  <div className="mb-2 flex items-baseline justify-between gap-3">
                    <h3 className="text-[14.5px] font-semibold text-ink">{c.n}.{j + 1} {g.title}</h3>
                    <Link className="link shrink-0 text-[12.5px]" href={g.path}>Open this page</Link>
                  </div>
                  <ol className="space-y-1.5">
                    {g.steps.map((s, k) => (
                      <li key={k} className="flex gap-3 text-[13.5px]">
                        <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-brand-soft text-[12px] font-semibold text-navy">{k + 1}</span>
                        <span className="pt-0.5">{s}</span>
                      </li>))}
                  </ol>
                </article>))}
            </div>
          </section>))}
      </div>
    </div>
  </>);
}
