'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import {
  linkClientLogin,
  listClientLogins,
  unlinkClientLogin,
  type ClientLogin,
} from '@/lib/reseller/client-logins';

interface ClientLoginsPanelProps {
  /** UUID of the selected client (tenant). */
  tenantId: string;
  /** Client name for the header. */
  clientName?: string;
}

function formatDate(value: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

/**
 * Lets reseller staff see which logins can open a client's console, link a
 * login by the email the client signed up with, and remove one. The database
 * decides who may do this; the panel only shows the result.
 */
export function ClientLoginsPanel({ tenantId, clientName }: ClientLoginsPanelProps) {
  const supabase = useMemo(() => createClient(), []);
  const [logins, setLogins] = useState<ClientLogin[]>([]);
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const result = await listClientLogins(supabase, tenantId);
    if (result.ok) {
      setLogins(result.data);
    } else {
      setLogins([]);
      setError(result.message);
    }
    setLoading(false);
  }, [supabase, tenantId]);

  // The page mounts a fresh panel for each client (key = tenant id), so the
  // first load needs no state reset here.
  useEffect(() => {
    let cancelled = false;
    void listClientLogins(supabase, tenantId).then((result) => {
      if (cancelled) return;
      if (result.ok) {
        setLogins(result.data);
      } else {
        setError(result.message);
      }
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [supabase, tenantId]);

  const handleLink = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      setBusy(true);
      setError(null);
      setNotice(null);
      const result = await linkClientLogin(supabase, tenantId, email);
      if (result.ok) {
        setNotice(
          result.data === 'already_linked'
            ? `${email.trim()} can already open this client's console.`
            : `${email.trim()} can now open this client's console.`,
        );
        setEmail('');
        await refresh();
      } else {
        setError(result.message);
      }
      setBusy(false);
    },
    [supabase, tenantId, email, refresh],
  );

  const handleRemove = useCallback(
    async (login: ClientLogin) => {
      if (!window.confirm(`Remove ${login.email} from ${clientName || 'this client'}?`)) return;
      setBusy(true);
      setError(null);
      setNotice(null);
      const result = await unlinkClientLogin(supabase, tenantId, login.userId);
      if (result.ok) {
        setNotice(`${login.email} can no longer open this client's console.`);
        await refresh();
      } else {
        setError(result.message);
      }
      setBusy(false);
    },
    [supabase, tenantId, clientName, refresh],
  );

  return (
    <div className="w-full rounded-2xl border border-white/10 bg-slate-950/15 backdrop-blur-md p-4 md:p-5">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-[11px] font-bold tracking-[0.2em] uppercase text-white/80">
          Client logins{clientName ? ` · ${clientName}` : ''}
        </h3>
        {loading && <span className="text-[10px] text-white/40">Loading…</span>}
      </div>

      {!loading && logins.length === 0 && !error && (
        <p className="mt-3 text-xs text-white/60">No login can open this client&apos;s console yet.</p>
      )}

      {logins.length > 0 && (
        <ul className="mt-3 divide-y divide-white/10">
          {logins.map((login) => (
            <li key={login.userId} className="flex items-center justify-between gap-3 py-2">
              <div className="min-w-0">
                <p className="truncate text-sm text-white">{login.email}</p>
                <p className="text-[10px] text-white/50">
                  {login.role}
                  {login.signedUpAt ? ` · signed up ${formatDate(login.signedUpAt)}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleRemove(login)}
                disabled={busy}
                className="shrink-0 rounded-lg border border-red-500/40 px-3 py-1 text-[10px] font-bold uppercase tracking-widest text-red-300 hover:bg-red-500/10 disabled:opacity-40"
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={(e) => void handleLink(e)} className="mt-4 flex flex-col gap-2 sm:flex-row">
        <label htmlFor={`client-login-email-${tenantId}`} className="sr-only">
          Email your client signed up with
        </label>
        <input
          id={`client-login-email-${tenantId}`}
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="Email your client signed up with"
          autoComplete="off"
          className="flex-1 rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-sm text-white placeholder:text-white/40 focus:border-cyan-400/60 focus:outline-none"
        />
        <button
          type="submit"
          disabled={busy || !email.trim()}
          className="rounded-lg border border-cyan-400/50 bg-cyan-500/10 px-4 py-2 text-[11px] font-bold uppercase tracking-widest text-cyan-200 hover:bg-cyan-500/20 disabled:opacity-40"
        >
          Link login
        </button>
      </form>
      <p className="mt-2 text-[10px] text-white/50">
        Link a login only after your client tells you they just signed up with this email.
      </p>

      {error && <p className="mt-2 text-xs text-red-300" role="alert">{error}</p>}
      {notice && <p className="mt-2 text-xs text-emerald-300" role="status">{notice}</p>}
    </div>
  );
}
