'use client';

import type { CSSProperties, ReactNode } from 'react';
import { useRef, useState, useEffect } from 'react';
import { OverlayController } from '@/components/client/OverlayController';
import { ZeederProvider, type ZeederClientProfile } from '@/contexts/ZeederContext';
import { StudioDraftProvider } from '@/contexts/StudioDraftContext';
import ConsoleHeader from '@/components/client/ConsoleHeader';
import { VoiceProvider } from '@/providers/voice-provider';
import type { AuthContext } from '@/lib/actions/auth-middleware';
import { createClient as createSupabaseClient } from '@/lib/supabase/client';
import { resolveClientTenant } from '@/lib/client/resolveClientTenant';
import { loadClientConsoleBrand, type ClientConsoleBrand } from '@/lib/client/console-brand';
import { PLATFORM_BRAND } from '@/config/platform-brand';
import { THEME_PORTAL_ID, themeVariables } from '@/lib/branding/theme';
import { themeFontClasses } from '@/lib/branding/theme-fonts';

type CommandIntent = 'list_capabilities' | 'view_status' | 'get_help' | 'show_analytics' | null;

export default function ClientLayout({ children }: { children: ReactNode }) {
  const overlayRef = useRef<{ openCommands: () => void } | null>(null);
  const [commandIntent, setCommandIntent] = useState<CommandIntent>(null);
  const [clientProfile, setClientProfile] = useState<ZeederClientProfile | null>(null);
  const [transcript, setTranscript] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [authContext, setAuthContext] = useState<AuthContext | null>(null);
  // White-label: the console credits the client's reseller and names the
  // client's own business. Nothing is shown until both are read, so a
  // client never sees a placeholder or another company's brand.
  const [consoleBrand, setConsoleBrand] = useState<ClientConsoleBrand | null>(null);
  // Reseller staff opening a client's console sign back in at the reseller
  // login; clients at the client login.
  const [signInPath, setSignInPath] = useState<string>(PLATFORM_BRAND.routes.clientLogin);

  // ── Fetch authenticated client identity ────────────────────────────
  useEffect(() => {
    const supabase = createSupabaseClient();

    supabase.auth.getSession().then(async ({ data }) => {
      const session = data.session;
      console.log('[TRACE ClientLayout] Session:', session?.user?.id);
      console.log('[TRACE ClientLayout] User:', session?.user?.email);
      if (session?.user) {
        // One lookup decides the tenant and its reseller for this login: a
        // client opens their own tenant, reseller staff the client they picked.
        const resolved = await resolveClientTenant(supabase);
        console.log('[TRACE ClientLayout] resolveClientTenant result:', {
          tenantId: resolved.data,
          resellerSlug: resolved.resellerSlug,
          error: resolved.error,
        });

        if (resolved.access === 'staff') setSignInPath(PLATFORM_BRAND.routes.resellerLogin);

        if (resolved.error) {
          console.error('[ClientLayout] Failed to resolve client tenant:', resolved.error.message);
          return; // Exit early — clientProfile stays null, UI shows error state
        }

        if (!resolved.resellerSlug) {
          console.error('[ClientLayout] Reseller slug is missing - cannot initialize client profile');
          return; // Exit early — clientProfile stays null, UI shows error state
        }

        const profile = {
          id: session.user.id,
          name: session.user.user_metadata?.name ?? session.user.email?.split('@')[0] ?? 'Client',
          email: session.user.email ?? '',
          resellerSlug: resolved.resellerSlug,
          lastLogin: session.user.last_sign_in_at ?? undefined,
        };
        console.log('[TRACE ClientLayout] Setting clientProfile:', profile);
        setClientProfile(profile);

        if (resolved.data) {
          setConsoleBrand(await loadClientConsoleBrand(supabase, resolved.data));
        }

        setAuthContext({
          userId: session.user.id,
          tenantId: resolved.data ?? '',
          // app_metadata only: users can edit their own user_metadata.
          role: session.user.app_metadata?.role,
        });
      }
    });
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handler = (event: MessageEvent) => {
      let eventData = event.data;

      // Handle both stringified and object payloads
      if (typeof eventData === 'string') {
        try {
          eventData = JSON.parse(eventData);
        } catch {
          return; // Not valid JSON
        }
      }

      if (eventData?.type === 'hannah:intent-command') {
        const data = (eventData as Record<string, unknown>).data as Record<string, unknown> | undefined;
        const intentRaw = data?.intent;
        if (typeof intentRaw === 'string') {
          setCommandIntent(intentRaw as CommandIntent);
        }
      }
    };

    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, []);

  // The plan's name for the header badge, from the same server rule as the
  // plan card; none for a client whose reseller manages the plan.
  const [planName, setPlanName] = useState<string | null>(null);
  const planTenantId = authContext?.tenantId ?? '';
  useEffect(() => {
    if (!planTenantId) return;
    let cancelled = false;
    const loadPlan = async () => {
      const token = (await createSupabaseClient().auth.getSession()).data.session?.access_token;
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch(`/api/client/entitlements?tenantId=${encodeURIComponent(planTenantId)}`, { headers });
      if (!res.ok) return;
      const body = (await res.json()) as { planName?: unknown };
      if (!cancelled) setPlanName(typeof body.planName === 'string' && body.planName.trim() ? body.planName.trim() : null);
    };
    loadPlan().catch((err) => console.error('[ClientLayout] plan could not be read:', err));
    return () => {
      cancelled = true;
    };
  }, [planTenantId]);

  const supabase = createSupabaseClient();
  const provider = consoleBrand?.provider ?? null;

  // Night studio theme in the provider's accent. Until the brand is read, and
  // for a provider with no colour, the theme stays neutral: a client never
  // sees another company's colour.
  const themeStyle = themeVariables(provider?.primaryColor ?? null, consoleBrand?.panelBorder ?? null) as CSSProperties;

  const innerContent = (
    <div
      className={`lc-theme ${themeFontClasses} font-lc-body antialiased text-lc-text min-h-screen bg-transparent overflow-x-clip flex flex-col`}
      style={themeStyle}
    >
      {/* Fixed backdrop behind the glass: dark gradient and a glow in the accent */}
      <div className="lc-backdrop fixed top-0 left-0 w-[100vw] h-[100vh] z-[-10]" aria-hidden="true" />

      <ConsoleHeader
        brand={consoleBrand}
        planName={planName}
        signInPath={signInPath}
        onTranscriptChange={setTranscript}
        onRecordingStateChange={setIsRecording}
      />

      {/* STT Layer - Dedicated full-width container beneath header */}
      <div className="w-full px-4 mt-2 h-5 flex items-center justify-center">
        <span className={`text-lc-accent-text/60 text-[10px] font-mono uppercase tracking-tight italic transition-opacity duration-200 ${
          transcript || isRecording ? 'opacity-100' : 'opacity-30'
        }`}>
          {transcript ? `Detected: "${transcript}"` : (isRecording ? 'Listening...' : '\u2009')}
        </span>
      </div>

      {/* Page Content — flex-1 pushes footer to bottom */}
      <main className="flex-1 w-full">
        {children}
      </main>

      {/* Modals portal here so they keep the theme (see THEME_PORTAL_ID) */}
      <div id={THEME_PORTAL_ID} />

      {/* Overlay Controller */}
      <OverlayController ref={overlayRef} commandIntent={commandIntent ?? undefined} onCommandClose={() => setCommandIntent(null)} clientProfile={clientProfile} />

    </div>
  );

  return (
    <StudioDraftProvider>
    <ZeederProvider clientProfile={clientProfile ?? undefined}>
    {authContext ? (
      <VoiceProvider
        authContext={authContext}
        supabase={supabase}
        enableGlobalHotkey={true}
        enableAudio={true}
      >
        {innerContent}
      </VoiceProvider>
    ) : innerContent}
    </ZeederProvider>
    </StudioDraftProvider>
  );
}