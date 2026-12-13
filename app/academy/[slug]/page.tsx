import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, Clock3, GraduationCap } from 'lucide-react';
import { Content, formatDate } from 'v0-cms/react';
import { Badge } from '@/components/ui/badge';
import { cms } from '@/lib/cms';

export async function generateStaticParams() {
  const lessons = await cms.getEntries('academy');
  return lessons.filter((entry) => entry.data.status === 'published').map((entry) => ({ slug: entry.slug }));
}

export async function generateMetadata({ params }: { params: { slug: string } }) {
  const lesson = await cms.getEntry('academy', params.slug);
  if (!lesson || lesson.data.status !== 'published') return { title: 'Lesson not found | OiK Academy' };
  return {
    title: `${lesson.title} | OiK Academy`,
    description: lesson.data.description ?? 'A practical learning guide from OiK Academy.',
  };
}

export default async function AcademyLessonPage({ params }: { params: { slug: string } }) {
  const lesson = await cms.getEntry('academy', params.slug);
  if (!lesson || lesson.data.status !== 'published') notFound();

  return (
    <main className="min-h-screen bg-slate-50 text-slate-950">
      <header className="border-b bg-white">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-4 px-5 py-4">
          <Link href="/academy" className="flex items-center gap-3 rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-emerald-700">
            <span className="flex size-10 items-center justify-center rounded-xl bg-emerald-800 text-white"><GraduationCap aria-hidden="true" className="size-5" /></span>
            <span><span className="block text-sm font-semibold">OiK Academy</span><span className="block text-xs text-slate-500">Learning for better operations</span></span>
          </Link>
          <Link href="/" className="text-sm font-medium text-slate-600 hover:text-emerald-800">Back to CRM</Link>
        </div>
      </header>
      <article className="mx-auto max-w-3xl px-5 py-10 sm:py-14">
        <Link href="/academy" className="inline-flex items-center gap-2 text-sm font-medium text-emerald-800 hover:underline"><ArrowLeft aria-hidden="true" className="size-4" />All lessons</Link>
        <div className="mt-8 flex flex-wrap gap-2"><Badge variant="secondary">{lesson.data.category}</Badge><Badge variant="outline">{lesson.data.level}</Badge></div>
        <h1 className="mt-4 text-balance text-4xl font-semibold tracking-tight sm:text-5xl">{lesson.title}</h1>
        {lesson.data.description && <p className="mt-4 text-lg leading-relaxed text-slate-600">{lesson.data.description}</p>}
        <div className="mt-5 flex flex-wrap items-center gap-4 text-sm text-slate-500">
          <span className="flex items-center gap-2"><Clock3 aria-hidden="true" className="size-4" />{lesson.data.durationMinutes} min read</span>
          {lesson.data.date && <time dateTime={lesson.data.date}>{formatDate(lesson.data.date)}</time>}
        </div>
        <div className="academy-content mt-10 border-t border-slate-200 pt-8">
          <Content markdown={lesson.body} />
        </div>
      </article>
    </main>
  );
}
