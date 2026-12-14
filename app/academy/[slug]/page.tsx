import { notFound } from 'next/navigation';
import Link from 'next/link';
import { Content } from 'v0-cms/react';
import { cms } from '@/lib/cms';

type PageProps = { params: { slug: string } };

export async function generateStaticParams() {
  const entries = await cms.getEntries('academy');
  return entries.filter((entry) => entry.data.status === 'published').map((entry) => ({ slug: entry.slug }));
}

export async function generateMetadata({ params }: PageProps) {
  const entry = await cms.getEntry('academy', params.slug);
  if (!entry || entry.data.status !== 'published') return {};
  return { title: `${entry.title} | OiK Academy`, description: entry.data.description };
}

export default async function AcademyLessonPage({ params }: PageProps) {
  const entry = await cms.getEntry('academy', params.slug);
  if (!entry || entry.data.status !== 'published') notFound();

  return (
    <main className="min-h-screen bg-slate-50 px-5 py-10 text-slate-900 sm:py-16">
      <article className="mx-auto flex max-w-3xl flex-col gap-8 rounded-2xl border border-slate-200 bg-white p-6 sm:p-10">
        <Link href="/academy" className="w-fit text-sm font-semibold text-slate-600 underline underline-offset-4">Back to Academy</Link>
        <header className="flex flex-col gap-3">
          <p className="text-sm font-medium text-slate-500">{entry.data.category} · {entry.data.durationMinutes} minute lesson</p>
          <h1 className="text-balance text-3xl font-semibold tracking-tight sm:text-4xl">{entry.title}</h1>
          <p className="text-pretty leading-relaxed text-slate-600">{entry.data.description}</p>
        </header>
        <Content markdown={entry.body} className="academy-content" />
      </article>
    </main>
  );
}
