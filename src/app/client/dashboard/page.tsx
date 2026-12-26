'use client';

import { useCallback, useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { resolveClientTenant } from '@/lib/client/resolveClientTenant';
import { LiveChatInbox } from '@/components/ui/live-chat/LiveChatInbox';
import InstallWidgetCard from '@/components/client/InstallWidgetCard';
import PlanCard from '@/components/client/PlanCard';
import KpiRow from '@/components/client/dashboard/KpiRow';
import SetupChecklist from '@/components/client/dashboard/SetupChecklist';
import RecentLeads from '@/components/client/dashboard/RecentLeads';
import { useInitialSession } from '@/lib/client/initial-session';
import { setupIsComplete, type DashboardSummary } from '@/lib/client/dashboard-summary';

type SummaryState =
  | { kind: 'loading' }
  | { kind: 'ready'; summary: DashboardSummary }
  | { kind: 'error'; message: string };

function summaryError(status: number): string {
  if (status === 401) return 'Your session has ended. Please sign in again.';
  if (status === 403 || status === 404) return "This dashboard isn't available to your sign-in.";
  return 'We could not load your figures. Please reload the page.';
}

export default function ClientDashboardPage() {
  const initial = useInitialSession();
  // The tenant from the server's snapshot, or the one looked up below when
  // the snapshot has none.
  const [resolvedTenantId, setTenantId] = useState<string>('');
  const tenantId = initial?.tenantId || resolvedTenantId;
  const [mounted, setMounted] = useState(false);
  const [state, setState] = useState<SummaryState>({ kind: 'loading' });

  useEffect(() => {
    const id = setTimeout(() => setMounted(true), 0);
    return () => clearTimeout(id);
  }, []);

  useEffect(() => {
    const verifyAuth = async () => {
      const supabase = createClient();
      const { data } = await supabase.auth.getSession();
      if (!data.session) {
        window.location.replace('/client-auth');
        return;
      }
      if (!tenantId) {
        const { data: found } = await resolveClientTenant();
        if (found) {
          setTenantId(found);
        }
      }
    };
    verifyAuth();
  }, [tenantId]);

  const loadSummary = useCallback(async (): Promise<SummaryState> => {
    const token = initial?.access_token || (await createClient().auth.getSession()).data.session?.access_token;
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`/api/client/dashboard?tenantId=${encodeURIComponent(tenantId)}`, {
      headers,
      cache: 'no-store',
    });
    if (!res.ok) return { kind: 'error', message: summaryError(res.status) };
    return { kind: 'ready', summary: (await res.json()) as DashboardSummary };
  }, [tenantId, initial?.access_token]);

  useEffect(() => {
    if (!tenantId) return;
    let cancelled = false;
    const refresh = () =>
      loadSummary()
        .then((next) => {
          if (!cancelled) setState(next);
        })
        .catch(() => {
          if (!cancelled) setState({ kind: 'error', message: summaryError(0) });
        });
    refresh();
    // Figures move as visitors chat; refresh when the tab comes back into view.
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [tenantId, loadSummary]);

  const summary = state.kind === 'ready' ? state.summary : null;
  const testChatHref = summary ? `/widget/${encodeURIComponent(summary.tenantId)}` : '';
  const showSetup = summary ? !setupIsComplete(summary.setup) : false;

  const testChatButton = summary ? (
    <a
      href={testChatHref}
      target="_blank"
      rel="noopener noreferrer"
      className="rounded-lg border border-white/15 px-3 py-1.5 text-xs font-semibold text-zinc-100 transition hover:bg-white/10"
    >
      Open a test chat
    </a>
  ) : null;

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 pb-10 sm:px-6">
      {summary && showSetup && (
        <div>
          <h1 className="font-lc-display text-2xl font-semibold text-white md:text-3xl">
            {summary.businessName ? `Welcome, ${summary.businessName}` : 'Welcome'}
          </h1>
          <p className="mt-1 text-sm text-zinc-400">
            Finish the steps below and your assistant starts answering visitors.
          </p>
        </div>
      )}

      {state.kind === 'loading' && tenantId && (
        <p className="text-xs text-zinc-400">Loading your figures…</p>
      )}
      {state.kind === 'error' && <p className="text-xs text-red-400">{state.message}</p>}
      {summary && <KpiRow summary={summary} />}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_400px] lg:items-start">
        <div className="flex min-w-0 flex-col gap-6">
          {summary && showSetup && <SetupChecklist steps={summary.setup} testChatHref={testChatHref} />}
          {mounted && tenantId && (
            <LiveChatInbox tenantId={tenantId} accessToken={initial?.access_token} emptyAction={testChatButton} />
          )}
          {summary && <RecentLeads leads={summary.leads.recent} />}
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          {tenantId && <PlanCard tenantId={tenantId} />}
          {tenantId && <InstallWidgetCard tenantId={tenantId} sites={summary?.sites} />}
        </div>
      </div>
    </div>
  );
}
