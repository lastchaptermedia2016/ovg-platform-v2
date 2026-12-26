
import { TenantProvider } from "@/providers/tenant-provider";
import { getPublicWidgetConfig } from "@/core/tenant/db";
import { notFound } from "next/navigation";
import { headers } from "next/headers";
import { after } from "next/server";
import { resolveWidgetGreeting } from "@/lib/widget/greeting";
import { embeddingSiteHost } from "@/lib/widget/site-host";
import { recordWidgetSighting } from "@/lib/widget/sightings";
import WidgetPresence from "./WidgetPresence";
import WidgetPreviewOnly from "./WidgetPreviewOnly";
import { isWidgetLive, viewerCanPreview } from "@/lib/selfserve/widget-live";
import { widgetPoweredBy } from "@/lib/billing/widget-badge";
import ChatWidget from "./ChatWidgetClient";
import { migrateLegacyBranding } from "@/lib/schemas/tenant-config.canonical";
import type { CanonicalBranding } from "@/lib/schemas/tenant-config.canonical";

// Force dynamic rendering so branding updates are always fresh on embedded sites.
// Without this, Next.js may cache the page at the edge, causing stale branding
// to persist for visitors after a reseller saves changes.
export const revalidate = 0;
export const dynamic = "force-dynamic";

export default async function WidgetPage({
  params,
}: {
  params: Promise<{ tenantId: string }>;
}) {
  const { tenantId } = await params;

  console.log("DEBUG WIDGET ROUTE:", { param: tenantId });

  // ─── PUBLIC EMBED LOADER ───────────────────────────────────────────────────
  // Anonymous visitors have no session, so the server anon client cannot read
  // `tenants` directly (RLS only grants authenticated resellers). The
  // SECURITY DEFINER RPC `get_public_widget_config` returns ONLY the `branding`
  // and `suggestedActions` subtrees of widget_config — never PII, integration
  // secrets, or AI prompts. Unknown tenant_id → 404.
  // ─────────────────────────────────────────────────────────────────────────
  const publicCfg = await getPublicWidgetConfig(tenantId);
  console.log("DEBUG WIDGET ROUTE RESULT:", {
    param: tenantId,
    found: !!publicCfg,
  });

  if (!publicCfg) {
    notFound();
  }

  // ─── PREVIEW MODE ──────────────────────────────────────────────────────────
  // An unpaid self-serve account's widget is preview only: it renders for its
  // own signed-in team (the console preview) and nowhere else, until a plan is
  // active. Reseller-managed clients are always live.
  // ─────────────────────────────────────────────────────────────────────────
  const live = await isWidgetLive(tenantId);
  if (!live && !(await viewerCanPreview(tenantId))) {
    return <WidgetPreviewOnly />;
  }

  // ─── WHERE THE WIDGET RUNS ─────────────────────────────────────────────────
  // A live widget loaded from a page on another site records that site's host,
  // so the client's dashboard can show the code is installed. The console's
  // own preview is skipped. Written after the response, so visitors never wait.
  // ─────────────────────────────────────────────────────────────────────────
  if (live) {
    const requestHeaders = await headers();
    const siteHost = embeddingSiteHost(requestHeaders.get("referer"), requestHeaders.get("host"));
    if (siteHost) after(() => recordWidgetSighting(tenantId, siteHost));
  }

  const rawWidgetConfig = publicCfg.widget_config;

  const canonicalConfig = rawWidgetConfig
    ? migrateLegacyBranding(rawWidgetConfig)
    : null;

  const canonicalBranding: CanonicalBranding | null =
    canonicalConfig?.branding ?? null;

  const suggestedActions = canonicalConfig?.suggestedActions ?? [];

  // The client's greeting, or the standard one: the same rule the chat route
  // uses to tell the model what the visitor was greeted with.
  const greeting = resolveWidgetGreeting(canonicalConfig?.greeting);

  // Teaser popup copy for the minimized widget; undefined → widget falls back
  // to its neutral default message and "Chat with us →" CTA.
  const peekMessage = canonicalConfig?.peekMessage ?? undefined;

  const peekCta = canonicalConfig?.peekCta ?? undefined;

  // Teaser timing (ms); undefined → the widget's defaults (appears after 3 s, stays).
  const peekDelayMs = canonicalConfig?.peekDelayMs ?? undefined;

  const peekDurationMs = canonicalConfig?.peekDurationMs ?? undefined;

  const features = canonicalConfig?.features ?? undefined;

  // "Powered by" badge: shown on plans that do not include removing it.
  const poweredBy = await widgetPoweredBy(tenantId);

  // Live verification logging
  console.log("🎨 WIDGET_CONFIG BRANDING:", rawWidgetConfig);
  console.log("🔧 CANONICAL BRANDING:", canonicalBranding);

  return (
    <TenantProvider>
      <WidgetPresence tenantId={tenantId} widgetPosition={canonicalBranding?.widgetPosition} />
      <ChatWidget tenantId={tenantId} branding={canonicalBranding} widgetPosition={canonicalBranding?.widgetPosition} suggestedActions={suggestedActions} greeting={greeting} peekMessage={peekMessage} peekCta={peekCta} peekDelayMs={peekDelayMs} peekDurationMs={peekDurationMs} features={features} poweredBy={poweredBy} />
    </TenantProvider>
  );
}
