import Link from 'next/link';
import type { ReactNode } from 'react';
import type { SetupStep, SetupStepKey } from '@/lib/client/dashboard-summary';

const STEP_TEXT: Record<SetupStepKey, { title: string; detail: string }> = {
  plan: { title: 'Choose a plan', detail: 'Your assistant shows on your website once a plan is active.' },
  persona: { title: 'Set your assistant’s persona', detail: 'Its name, voice and how it talks to your customers.' },
  branding: { title: 'Add your branding', detail: 'The logo and colours your visitors see in the chat.' },
  install: {
    title: 'Put the code on your website',
    detail: 'Copy it from Install on your website. This ticks off the moment your site loads it.',
  },
  test_chat: { title: 'Send a test chat', detail: 'Ask what a customer would, and see the answer arrive in your inbox.' },
};

function Check({ done }: { done: boolean }) {
  return done ? (
    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-400/15 text-emerald-300" aria-label="Done">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <polyline points="20 6 9 17 4 12" />
      </svg>
    </span>
  ) : (
    <span className="h-6 w-6 shrink-0 rounded-full border border-white/25" aria-label="Not done yet" />
  );
}

/**
 * "Get your assistant live": the steps still open, ticked from real data.
 * The dashboard shows it until every step is done.
 */
export default function SetupChecklist({
  steps,
  testChatHref,
}: {
  steps: SetupStep[];
  testChatHref: string;
}) {
  const done = steps.filter((step) => step.done).length;
  const left = steps.length - done;

  const action = (key: SetupStepKey): ReactNode => {
    const linkClass =
      'shrink-0 rounded-lg border border-white/15 px-3 py-1.5 text-xs font-semibold text-zinc-100 transition hover:bg-white/10';
    if (key === 'persona') return <Link href="/client/dashboard/studio/persona" className={linkClass}>Edit</Link>;
    if (key === 'branding') return <Link href="/client/dashboard/studio/branding" className={linkClass}>Edit</Link>;
    if (key === 'install') return <a href="#install" className={linkClass}>Get the code</a>;
    if (key === 'plan') return <a href="#plan" className={linkClass}>See plans</a>;
    return (
      <a href={testChatHref} target="_blank" rel="noopener noreferrer" className={linkClass}>
        Open a test chat
      </a>
    );
  };

  return (
    <section className="lc-panel rounded-2xl p-5 md:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-lc-display text-base font-semibold text-zinc-100">Get your assistant live</h2>
          <p className="mt-1 text-xs text-zinc-400">
            {left === 1 ? 'One step left.' : `${left} steps left.`} Most people finish in under ten minutes.
          </p>
        </div>
        <span className="rounded-full border border-white/15 px-3 py-1 text-xs font-semibold text-zinc-200">
          {done} of {steps.length} done
        </span>
      </div>
      <ol className="mt-4 divide-y divide-white/10">
        {steps.map((step) => (
          <li key={step.key} className="flex items-center gap-3 py-3">
            <Check done={step.done} />
            <div className="min-w-0 flex-1">
              <p className={`text-sm font-semibold ${step.done ? 'text-zinc-400 line-through decoration-white/30' : 'text-zinc-100'}`}>
                {STEP_TEXT[step.key].title}
              </p>
              {!step.done && <p className="mt-0.5 text-xs text-zinc-400">{STEP_TEXT[step.key].detail}</p>}
            </div>
            {!step.done && action(step.key)}
          </li>
        ))}
      </ol>
    </section>
  );
}
