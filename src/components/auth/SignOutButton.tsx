'use client';

import { useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { signOutAndLeave } from '@/lib/auth/sign-out';

/**
 * The console sign-out. Ends the session through signOutAndLeave and goes to
 * `redirectTo`, the sign-in page of the console it sits in. Each console
 * picks the look that matches its header.
 */

type Variant = 'pill' | 'link' | 'menu' | 'admin';

const STYLES: Record<Variant, string> = {
  pill:
    'px-4 py-2 min-h-[44px] text-[9px] font-medium tracking-wider uppercase transition-all duration-300 rounded-lg backdrop-blur-md border text-gray-300 hover:text-white border-white/10 hover:border-white/20 hover:bg-white/10 disabled:text-white/40 disabled:cursor-not-allowed',
  link:
    'text-[8.5px] md:text-[9.5px] tracking-[0.18em] uppercase font-light text-zinc-400 hover:text-cyan-400 transition-colors disabled:opacity-50',
  menu:
    'flex w-full items-center min-h-[44px] px-4 rounded-xl text-xs tracking-[0.18em] uppercase font-light text-zinc-300 hover:text-cyan-400 hover:bg-white/5 transition-colors font-agrandir disabled:opacity-50',
  admin:
    'rounded-lg border border-white/15 px-3 py-1.5 text-xs font-semibold text-gray-200 transition hover:bg-white/10 disabled:opacity-50',
};

export function SignOutButton({ redirectTo, variant = 'pill' }: { redirectTo: string; variant?: Variant }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSignOut = async () => {
    setBusy(true);
    setError(null);
    const failed = await signOutAndLeave(createClient().auth, redirectTo, (path) => window.location.replace(path));
    if (failed) {
      setError(failed);
      setBusy(false);
    }
  };

  return (
    <span className={variant === 'menu' ? 'flex flex-col' : 'inline-flex flex-col items-end'}>
      <button type="button" onClick={handleSignOut} disabled={busy} className={STYLES[variant]}>
        {busy ? 'Signing out…' : 'Sign out'}
      </button>
      {error && (
        <span role="alert" className="mt-1 px-1 text-[10px] normal-case tracking-normal text-red-400">
          {error}
        </span>
      )}
    </span>
  );
}
