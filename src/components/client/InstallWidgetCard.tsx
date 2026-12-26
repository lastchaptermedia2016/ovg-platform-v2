'use client';

import { useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { browserAppUrl, widgetEmbedHtml } from '@/lib/widget/embed-code';
import type { WidgetSite } from '@/lib/client/dashboard-summary';
import { RelativeTime } from '@/components/client/dashboard/RelativeTime';

type InstallState =
  | { kind: 'loading' }
  | { kind: 'live'; embedCode: string }
  | { kind: 'preview' }
  | { kind: 'error' };

/**
 * "Install on your website": the embed code once the widget is live, or a
 * note that the account is in preview until a plan is active. Whether the
 * account is live is the database's call (billing_status_is_live), the same
 * rule the public widget page applies.
 */
export default function InstallWidgetCard({
  tenantId,
  sites,
}: {
  tenantId: string;
  /** Websites where the widget has loaded, newest first; undefined while unknown. */
  sites?: WidgetSite[];
}) {
  const [state, setState] = useState<InstallState>({ kind: 'loading' });
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!tenantId) return;
    let cancelled = false;

    const load = async (): Promise<InstallState> => {
      const supabase = createClient();
      const { data: tenant, error: tenantError } = await supabase
        .from('tenants')
        .select('id, billing_account_id')
        .eq('id', tenantId)
        .maybeSingle();
      if (tenantError || !tenant) return { kind: 'error' };

      const billingAccountId: unknown = tenant.billing_account_id;
      if (typeof billingAccountId === 'string') {
        const { data: account, error: accountError } = await supabase
          .from('billing_accounts')
          .select('status')
          .eq('id', billingAccountId)
          .maybeSingle();
        if (accountError || !account) return { kind: 'error' };

        const { data: live, error: liveError } = await supabase.rpc('billing_status_is_live', {
          p_status: account.status,
        });
        if (liveError) return { kind: 'error' };
        if (live !== true) return { kind: 'preview' };
      }

      return { kind: 'live', embedCode: widgetEmbedHtml(browserAppUrl(), String(tenant.id)) };
    };

    load()
      .then((next) => {
        if (!cancelled) setState(next);
      })
      .catch(() => {
        if (!cancelled) setState({ kind: 'error' });
      });

    return () => {
      cancelled = true;
    };
  }, [tenantId]);

  const copy = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <section id="install" className="lc-panel w-full scroll-mt-6 rounded-2xl p-5 md:p-6">
      <h2 className="font-lc-display text-base font-semibold text-zinc-100">Install on your website</h2>

      {state.kind === 'loading' && <p className="mt-3 text-xs text-zinc-400">Checking your plan…</p>}

      {state.kind === 'error' && (
        <p className="mt-3 text-xs text-red-400">We could not load your install code. Please reload the page.</p>
      )}

      {state.kind === 'preview' && (
        <div className="mt-3 space-y-1 text-sm text-zinc-300">
          <p className="font-semibold text-amber-300">Activate a plan to go live.</p>
          <p className="text-xs text-zinc-400">
            Your assistant is in preview. Try it here in your console; it shows on your website once a plan is
            active. Choose one under Your plan.
          </p>
        </div>
      )}

      {state.kind === 'live' && (
        <div className="mt-3 space-y-2">
          <p className="text-xs text-zinc-400">
            Paste this just before the closing &lt;/body&gt; tag on every page where the assistant should appear.
          </p>
          <pre className="overflow-x-auto rounded-lg border border-white/10 bg-black/50 p-3 text-xs text-zinc-200">
            <code>{state.embedCode}</code>
          </pre>
          <button
            type="button"
            onClick={() => copy(state.embedCode)}
            className="rounded-lg border border-white/20 px-3 py-1.5 text-xs font-semibold text-zinc-100 transition hover:bg-white/10"
          >
            {copied ? 'Copied' : 'Copy code'}
          </button>
          <InstallStatus sites={sites} />
        </div>
      )}
    </section>
  );
}

/** Where the code is running: the newest site that loaded it, or a note that none has yet. */
function InstallStatus({ sites }: { sites?: WidgetSite[] }) {
  if (!sites) return null;
  const [latest, ...others] = sites;
  if (!latest) {
    return (
      <p className="flex items-center gap-2 text-xs text-zinc-400">
        <span className="inline-block h-2 w-2 rounded-full bg-zinc-500" aria-hidden="true" />
        Not seen on a website yet. This updates once a page with the code loads.
      </p>
    );
  }
  return (
    <p className="flex flex-wrap items-center gap-x-2 text-xs text-zinc-300">
      <span className="inline-block h-2 w-2 rounded-full bg-emerald-400" aria-hidden="true" />
      <span>
        Live on <span className="font-semibold text-zinc-100">{latest.host}</span>, seen{' '}
        <RelativeTime at={latest.lastSeenAt} />
      </span>
      {others.length > 0 && <span className="text-zinc-500">and {others.length} more</span>}
    </p>
  );
}
