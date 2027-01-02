import Link from 'next/link';
import type { CSSProperties } from 'react';
import {
  LEGAL_EFFECTIVE_DATE,
  LEGAL_ROUTES,
  LEGAL_VERSION,
  isLegalDraft,
  missingOwnerDetails,
  type LegalBlock,
  type LegalDocument,
} from '@/config/legal';
import { BrandLogo } from '@/components/marketing/home/BrandMark';
import { PLATFORM_BRAND, brandName } from '@/config/platform-brand';
import { themeVariables } from '@/lib/branding/theme';
import { themeFontClasses } from '@/lib/branding/theme-fonts';

/**
 * A legal document (terms or privacy policy) in the Night studio theme. These
 * pages belong to the platform itself, so they use the platform brand from
 * config, never a reseller's branding, and need no database.
 */
export default function LegalPage({ document }: { document: LegalDocument }) {
  const name = brandName();
  const draft = isLegalDraft();
  const missing = missingOwnerDetails();
  const other = document.slug === 'terms' ? 'privacy' : 'terms';
  const themeStyle = {
    ...themeVariables(PLATFORM_BRAND.colors.accent, PLATFORM_BRAND.colors.border),
    '--lc-backdrop-image': `url('${PLATFORM_BRAND.backdropImage}')`,
  } as CSSProperties;

  return (
    <main
      className={`lc-theme lc-backdrop ${themeFontClasses} min-h-screen w-full bg-fixed px-4 py-10`}
      style={themeStyle}
    >
      <div className="mx-auto w-full max-w-3xl">
        <Link href="/" className="mb-6 flex items-center justify-center gap-3" aria-label={`${name} home`}>
          <BrandLogo size={44} />
          <span className="font-lc-display text-lg font-bold tracking-tight text-lc-text">{name}</span>
        </Link>

        <article className="lc-panel rounded-2xl p-6 sm:p-10">
          <header className="border-b border-lc-line pb-6">
            <h1 className="font-lc-display text-3xl font-bold text-lc-text">{document.title}</h1>
            <p className="mt-2 text-sm text-lc-subtle">
              {LEGAL_EFFECTIVE_DATE ? `Effective ${LEGAL_EFFECTIVE_DATE}` : 'Not yet in effect'} · Version {LEGAL_VERSION}
            </p>
            <p className="mt-4 text-sm leading-relaxed text-lc-muted">{document.summary}</p>
          </header>

          {draft && (
            <div
              role="note"
              className="mt-6 rounded-lg border border-amber-300/30 bg-amber-400/10 px-4 py-3 text-sm text-amber-100"
            >
              <p className="font-semibold">This is a draft.</p>
              <p className="mt-1">
                {missing.length > 0
                  ? `A few details are still being added: ${missing.join(', ')}.`
                  : 'It takes effect on the date shown once it is published as final.'}
              </p>
            </div>
          )}

          <nav aria-label="Contents" className="mt-6">
            <ol className="grid gap-1 text-sm sm:grid-cols-2">
              {document.sections.map((section) => (
                <li key={section.id}>
                  <a href={`#${section.id}`} className="text-lc-accent-text hover:underline">
                    {section.heading}
                  </a>
                </li>
              ))}
            </ol>
          </nav>

          <div className="mt-8 space-y-8">
            {document.sections.map((section) => (
              <section key={section.id} id={section.id} className="scroll-mt-6">
                <h2 className="font-lc-display text-lg font-semibold text-lc-text">{section.heading}</h2>
                <div className="mt-3 space-y-3 text-sm leading-relaxed text-lc-muted">
                  {section.blocks.map((block, index) => (
                    <LegalBlockView key={index} block={block} />
                  ))}
                </div>
              </section>
            ))}
          </div>

          <footer className="mt-10 flex flex-wrap items-center justify-between gap-3 border-t border-lc-line pt-6 text-sm">
            <Link href={LEGAL_ROUTES[other]} className="font-semibold text-lc-accent-text hover:underline">
              {other === 'privacy' ? 'Read our privacy policy' : 'Read our terms of service'}
            </Link>
            <Link href="/" className="text-lc-muted hover:text-lc-text">
              Back to {name}
            </Link>
          </footer>
        </article>
      </div>
    </main>
  );
}

function LegalBlockView({ block }: { block: LegalBlock }) {
  if (block.kind === 'paragraph') return <p>{block.text}</p>;
  return (
    <ul className="list-disc space-y-1.5 pl-5">
      {block.items.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  );
}
