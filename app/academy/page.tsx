import Link from 'next/link';
import { ArrowRight, BookOpen, Clock3, GraduationCap } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cms } from '@/lib/cms';

export const metadata = {
  title: 'OiK Academy | OIK Investments',
  description: 'Practical CRM and operations learning for the OiK Investments team.',
};

export default async function AcademyPage() {
  const lessons = (await cms.getEntries('academy'))
    .filter((entry) => entry.data.status === 'published')
    .sort((a, b) => Number(b.data.featured) - Number(a.data.featured) || a.data.order - b.data.order);

  const featured = lessons.find((entry) => entry.data.featured) ?? lessons[0];
  const remaining = lessons.filter((entry) => entry.slug !== featured?.slug);

  return (
    <main className="min-h-screen bg-slate-50 text-slate-950">
      <header className="border-b bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-4">
          <Link href="/" className="flex items-center gap-3 rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-emerald-700">
            <span className="flex size-10 items-center justify-center rounded-xl bg-emerald-800 text-white"><GraduationCap aria-hidden="true" className="size-5" /></span>
            <span><span className="block text-sm font-semibold">OiK Academy</span><span className="block text-xs text-slate-500">Learning for better operations</span></span>
          </Link>
          <Button asChild variant="outline" size="sm"><Link href="/">Back to CRM</Link></Button>
        </div>
      </header>

      <div className="mx-auto max-w-6xl px-5 py-10 sm:py-14">
        <section className="grid gap-8 border-b border-slate-200 pb-10 md:grid-cols-[1fr_auto] md:items-end">
          <div className="max-w-2xl">
            <p className="mb-3 text-xs font-semibold uppercase tracking-[0.18em] text-emerald-800">OiK Investments · Academy</p>
            <h1 className="text-balance text-4xl font-semibold tracking-tight sm:text-5xl">Learn the work. <span className="text-emerald-800">Move it forward.</span></h1>
            <p className="mt-4 max-w-xl text-base leading-relaxed text-slate-600">Short, practical lessons for managing leads, opportunities, property sales and the workflows that connect them.</p>
          </div>
          <div className="flex items-center gap-2 text-sm text-slate-500"><BookOpen aria-hidden="true" className="size-4 text-emerald-800" />{lessons.length} {lessons.length === 1 ? 'lesson' : 'lessons'}</div>
        </section>

        {featured ? (
          <section className="grid gap-6 py-9 md:grid-cols-[1.1fr_0.9fr] md:items-center">
            <div className="flex aspect-[16/9] items-center justify-center overflow-hidden rounded-2xl bg-emerald-900 px-8 text-center text-emerald-50">
              <div className="max-w-sm"><GraduationCap aria-hidden="true" className="mx-auto size-10 text-emerald-200" /><p className="mt-4 text-xs font-medium uppercase tracking-[0.18em] text-emerald-200">Featured lesson</p><p className="mt-2 text-2xl font-semibold">{featured.data.category}</p></div>
            </div>
            <article className="flex flex-col items-start gap-4 py-2">
              <div className="flex flex-wrap gap-2"><Badge variant="secondary">{featured.data.category}</Badge><Badge variant="outline">{featured.data.level}</Badge></div>
              <h2 className="text-balance text-3xl font-semibold tracking-tight">{featured.title}</h2>
              {featured.data.description && <p className="max-w-lg text-base leading-relaxed text-slate-600">{featured.data.description}</p>}
              <div className="flex items-center gap-2 text-sm text-slate-500"><Clock3 aria-hidden="true" className="size-4" />{featured.data.durationMinutes} min</div>
              <Button asChild className="mt-1 bg-emerald-800 hover:bg-emerald-900"><Link href={`/academy/${featured.slug}`}>Start learning <ArrowRight aria-hidden="true" className="ml-2 size-4" /></Link></Button>
            </article>
          </section>
        ) : (
          <section className="my-10 rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
            <BookOpen aria-hidden="true" className="mx-auto size-8 text-emerald-800" />
            <h2 className="mt-4 text-xl font-semibold">Your Academy is ready</h2>
            <p className="mx-auto mt-2 max-w-lg text-sm leading-relaxed text-slate-600">Publish your first lesson in the CMS dashboard. Published Academy content will appear here automatically.</p>
          </section>
        )}

        {remaining.length > 0 && <section aria-labelledby="lesson-list-heading" className="border-t border-slate-200 pt-8">
          <div className="mb-5 flex items-end justify-between gap-4"><div><p className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald-800">Keep learning</p><h2 id="lesson-list-heading" className="mt-1 text-2xl font-semibold tracking-tight">All lessons</h2></div></div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {remaining.map((lesson) => <Link key={lesson.slug} href={`/academy/${lesson.slug}`} className="group rounded-xl border border-slate-200 bg-white p-5 transition-colors hover:border-emerald-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700">
              <div className="flex items-center justify-between gap-3"><Badge variant="secondary">{lesson.data.category}</Badge><ArrowRight aria-hidden="true" className="size-4 text-slate-400 transition-transform group-hover:translate-x-1" /></div>
              <h3 className="mt-5 text-lg font-semibold tracking-tight">{lesson.title}</h3>
              {lesson.data.description && <p className="mt-2 line-clamp-3 text-sm leading-relaxed text-slate-600">{lesson.data.description}</p>}
              <div className="mt-5 flex items-center gap-2 text-xs text-slate-500"><Clock3 aria-hidden="true" className="size-3.5" />{lesson.data.durationMinutes} min <span aria-hidden="true">·</span>{lesson.data.level}</div>
            </Link>)}
          </div>
        </section>}
      </div>
    </main>
  );
}
