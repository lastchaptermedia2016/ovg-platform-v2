'use client';

import { createClient } from '@/lib/supabase/client';
import { resolveClientTenant } from '@/lib/client/resolveClientTenant';
import TelemetryGrid from '@/components/dashboard/TelemetryGrid';
import SystemStatusMonitor from '@/components/dashboard/SystemStatusMonitor';
import ControlPanel from '@/components/dashboard/ControlPanel';
import { LiveChatInbox } from '@/components/ui/live-chat/LiveChatInbox';
import InstallWidgetCard from '@/components/client/InstallWidgetCard';
import PlanCard from '@/components/client/PlanCard';
import { useEffect, useState } from 'react';
import { useInitialSession } from '@/lib/client/initial-session';

export default function ClientDashboardPage() {
  const initial = useInitialSession();
  // The tenant from the server's snapshot, or the one looked up below when
  // the snapshot has none.
  const [resolvedTenantId, setTenantId] = useState<string>('');
  const tenantId = initial?.tenantId || resolvedTenantId;
  const [mounted, setMounted] = useState(false);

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

  return (
    <main className="flex flex-col gap-6 w-full max-w-7xl mx-auto px-4 sm:px-6">
      {tenantId && <PlanCard tenantId={tenantId} />}
      {tenantId && <InstallWidgetCard tenantId={tenantId} />}
      <TelemetryGrid tenantId={tenantId} />
      <SystemStatusMonitor statusItems={[]} />
      <ControlPanel pipelineLayers={[]} autoSync={false} realtimeUpdates={false} />
      {mounted && (
        <LiveChatInbox tenantId={tenantId} accessToken={initial?.access_token} />
      )}
    </main>
  );
}
