import Link from 'next/link';
import { cms } from '@/lib/cms';

export const metadata = {
  title: 'OiK Academy | OIK Investments',
  description: 'Practical training for property sales, finance and operations at OIK Investments.',
};

export default async function AcademyPage() {
  const entries = await cms.getEntries('academy');
  const lessons = entries
    .filter((entry) => entry.data.status === 'published')
    .sort((a, b) => Number(Boolean(b.data.featured)) - Number(Boolean(a.data.featured)) || String(b.data.date).localeCompare(String(a.data.date)));

  return (
    <main className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-5">
          <Link href="/enterprise" className="text-sm font-semibold tracking-wide">OIK INVESTMENTS</Link>
          <a href="https://crm-social-lead-capture-spec-oik-academy-cms-c10435b01b8708f1.v0.build" target="_blank" rel="noreferrer" className="text-sm font-medium text-slate-600 underline underline-offset-4">Manage lessons</a>
        </div>
      </header>
      <section className="mx-auto flex max-w-6xl flex-col gap-8 px-5 py-12 sm:py-16">
        <div className="max-w-2xl">
          <p className="text-sm font-semibold uppercase tracking-[0.16em] text-slate-500">OiK Academy</p>
          <h1 className="mt-3 text-balance text-4xl font-semibold tracking-tight sm:text-5xl">Practical knowledge for better operations.</h1>
          <p className="mt-4 text-pretty text-base leading-relaxed text-slate-600">Training notes for property due diligence, finance controls, sales and day-to-day delivery.</p>
        </div>
        {lessons.length === 0 ? <p className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">New Academy lessons will appear here when published.</p> : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {lessons.map((lesson) => (
              <article key={lesson.slug} className="flex flex-col gap-4 rounded-xl border border-slate-200 bg-white p-5">
                <div className="flex items-center justify-between gap-3 text-xs text-slate-500"><span>{lesson.data.category}</span><span>{lesson.data.durationMinutes} min</span></div>
                <div className="flex flex-1 flex-col gap-2"><h2 className="text-xl font-semibold leading-snug">{lesson.title}</h2><p className="text-sm leading-relaxed text-slate-600">{lesson.data.description}</p></div>
                <Link href={`/academy/${lesson.slug}`} className="text-sm font-semibold underline decoration-slate-300 underline-offset-4">Read lesson</Link>
              </article>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
