'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import SystemMicButton from '@/components/ui/zeeder/SystemMicButton';
import { SignOutButton } from '@/components/auth/SignOutButton';
import type { ClientConsoleBrand } from '@/lib/client/console-brand';
import { ProviderCredit } from '@/components/branding/ProviderCredit';

const NAV = [
  { href: '/client/dashboard', label: 'Dashboard', exact: true },
  { href: '/client/dashboard/appointments', label: 'Appointments', exact: false },
  { href: '/client/dashboard/studio/persona', label: 'Persona', exact: false },
  { href: '/client/dashboard/studio/branding', label: 'Branding', exact: false },
] as const;

/** Up to two initials of a business name, for when it has no logo. */
export function businessInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word));
  const letters = words.slice(0, 2).map((word) => Array.from(word.replace(/[^\p{L}\p{N}]/gu, ''))[0] ?? '');
  return letters.join('').toUpperCase();
}

function isActive(pathname: string, href: string, exact: boolean): boolean {
  return exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
}

function BusinessMark({ name, logoUrl }: { name: string; logoUrl: string | null }) {
  if (logoUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- The client's logo URL comes from the database; next/image remotePatterns cannot list every client's host.
      <img src={logoUrl} alt="" width={40} height={40} className="h-10 w-10 shrink-0 rounded-xl border border-white/10 bg-white/5 object-contain" />
    );
  }
  return (
    <span
      aria-hidden="true"
      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-lc-accent-text/30 bg-lc-accent/15 font-lc-display text-sm font-semibold text-lc-accent-text"
    >
      {businessInitials(name)}
    </span>
  );
}

/**
 * The client console's header: the client's own logo and business name with
 * their plan, credited to their reseller, then the console's pages, the mic
 * and sign-out. Collapses to a slide-out sheet below md.
 */
export default function ConsoleHeader({
  brand,
  planName,
  signInPath,
  onTranscriptChange,
  onRecordingStateChange,
}: {
  brand: ClientConsoleBrand | null;
  planName: string | null;
  signInPath: string;
  onTranscriptChange: (text: string) => void;
  onRecordingStateChange: (recording: boolean) => void;
}) {
  const pathname = usePathname() ?? '';
  const [menuOpen, setMenuOpen] = useState(false);
  const provider = brand?.provider ?? null;
  const businessName = brand?.businessName ?? null;

  // Lock body scroll while the mobile sheet is open.
  useEffect(() => {
    document.body.style.overflow = menuOpen ? 'hidden' : '';
    return () => {
      document.body.style.overflow = '';
    };
  }, [menuOpen]);

  return (
    <>
      <header className="w-full border-b border-lc-line bg-[rgba(10,11,15,0.45)] backdrop-blur-xl">
        <div className="mx-auto flex w-full max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            {businessName && <BusinessMark name={businessName} logoUrl={brand?.businessLogoUrl ?? null} />}
            <div className="min-w-0">
              <div className="flex min-w-0 items-center gap-2">
                {businessName && (
                  <span className="truncate font-lc-display text-base font-semibold text-white md:text-lg">
                    {businessName}
                  </span>
                )}
                {planName && (
                  <span className="hidden shrink-0 rounded-full border border-lc-accent-text/40 bg-lc-accent/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-lc-accent-text sm:inline">
                    {planName}
                  </span>
                )}
              </div>
              {provider && (
                <span className="block truncate text-[11px] text-zinc-400">Powered by <ProviderCredit name={provider.name} /></span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 md:gap-5">
            <nav className="hidden items-center gap-1 md:flex" aria-label="Console">
              {NAV.map((item) => {
                const active = isActive(pathname, item.href, item.exact);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={active ? 'page' : undefined}
                    className={[
                      'rounded-lg px-3 py-1.5 text-sm transition-colors',
                      active ? 'bg-white/10 font-semibold text-white' : 'text-zinc-400 hover:bg-white/5 hover:text-white',
                    ].join(' ')}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </nav>

            <SystemMicButton onTranscriptChange={onTranscriptChange} onRecordingStateChange={onRecordingStateChange} />

            <div className="hidden md:block">
              <SignOutButton redirectTo={signInPath} variant="admin" />
            </div>

            <button
              type="button"
              onClick={() => setMenuOpen(true)}
              aria-label="Open menu"
              aria-expanded={menuOpen}
              className="flex h-11 w-11 items-center justify-center rounded-lg border border-white/10 bg-slate-950/40 text-white transition-colors hover:border-white/20 md:hidden"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <line x1="3" y1="6" x2="21" y2="6" />
                <line x1="3" y1="12" x2="21" y2="12" />
                <line x1="3" y1="18" x2="21" y2="18" />
              </svg>
            </button>
          </div>
        </div>
      </header>

      {menuOpen && (
        <div className="fixed inset-0 z-50 md:hidden" role="dialog" aria-modal="true" aria-label="Navigation menu">
          <button
            type="button"
            aria-label="Close menu"
            onClick={() => setMenuOpen(false)}
            className="absolute inset-0 bg-black/60 backdrop-blur-sm"
          />
          <div className="absolute right-0 top-0 flex h-full w-64 max-w-[80vw] flex-col border-l border-white/10 bg-slate-950/95 shadow-2xl backdrop-blur-xl">
            <div className="flex items-center justify-between border-b border-white/10 px-4 py-4">
              <span className="font-lc-display text-sm font-semibold text-zinc-200">Menu</span>
              <button
                type="button"
                onClick={() => setMenuOpen(false)}
                aria-label="Close menu"
                className="-mr-2 flex h-11 w-11 items-center justify-center rounded-lg text-zinc-300 transition-colors hover:bg-white/5"
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>
            <nav className="flex flex-col gap-1 p-3" aria-label="Console">
              {NAV.map((item) => {
                const active = isActive(pathname, item.href, item.exact);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMenuOpen(false)}
                    aria-current={active ? 'page' : undefined}
                    className={[
                      'flex min-h-[44px] items-center rounded-xl px-4 text-sm transition-colors',
                      active ? 'bg-white/10 font-semibold text-white' : 'text-zinc-300 hover:bg-white/5 hover:text-white',
                    ].join(' ')}
                  >
                    {item.label}
                  </Link>
                );
              })}
              <SignOutButton redirectTo={signInPath} variant="menu" />
            </nav>
            {planName && (
              <div className="mt-auto border-t border-white/10 px-4 py-4 text-xs text-zinc-400">
                Plan: <span className="font-semibold text-zinc-200">{planName}</span>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
