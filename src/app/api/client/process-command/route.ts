/**
 * @file route.ts
 *
 * Client Process-Command API
 *
 * Surface-isolated voice-to-action bridge for the client surface.
 * This endpoint is the sovereign destination for `useZeederVoice` and contains
 * NO reseller data by construction — it never imports `src/lib/reseller/*`,
 * `src/contexts/HannahContext`, or `src/hooks/use-voice-command`. The boundary
 * is the endpoint itself, not the caller's identity, so a shared reseller+client
 * email cannot leak reseller capability state onto the client surface.
 *
 * @remarks
 * This module is intentionally **zero-dependency** with respect to the
 * reseller domain.
 *
 * Access: signed-in users only (gateSignedInAiRoute). The command runs
 * against a tenant the user can reach: one they name, when they are a member
 * of its billing account or staff of its reseller, else the tenant the client
 * console has open for them. The public widget uses /api/widget/chat/process.
 *
 * The Studio's test chat of the widget (context.surface 'chat-widget-embed')
 * answers as the live widget would, saves nothing, and counts each turn
 * against the account's conversations exactly like a visitor turn on the live
 * widget (widget_begin_turn before anything answers, record_usage after a
 * served reply, the turn's model cost in usage_cost_log).
 */

import Groq from 'groq-sdk';
import type { SupabaseClient } from '@supabase/supabase-js';
import { NextRequest, NextResponse } from 'next/server';
import { createAuthClient } from '@/lib/auth/server';
import { getTenantBySlug } from '@/core/tenant/db';
import { clientIp, gateSignedInAiRoute } from '@/lib/security/ai-route-gate';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { userCanAccessTenant } from '@/lib/auth/tenant-access';
import { beginWidgetTurn, logUsageCost, recordUsage, type WidgetTurn } from '@/lib/billing/usage';
import { scheduleUsageAlert } from '@/lib/billing/usage-alerts';
import { buildBookingCapture } from '@/lib/booking/booking-capture';
import { upsertAppointmentLead } from '@/lib/booking/lead-dedup';
import { z } from 'zod';
import { zeederActionRegistry, isZeederActionId, type ZeederActionId } from '@/lib/zeeder/action-registry';
import { CLIENT_SYSTEM_REGISTRY, type ClientSystemItem } from '@/lib/client-system-registry';
import { extractPersonaMode, hasPersonaModeIntent } from '@/lib/ai/extract-persona-mode';
import { buildSystemPrompt, type KnowledgeEntry } from '@/lib/ai/system-prompt-builder';
import { buildActionSummary, buildNavigationSummary, humanizeSummary } from '@/lib/ai/conversational-voice';
import { hasNavigationIntent, isDashboardAlias, resolveClientStudioTab, resolveNavigationTarget } from '@/lib/voice/client-routes';
import { getTenantKnowledgeContext, type KnowledgeItem } from '@/lib/reseller/tenant-knowledge-engine';
import { getClientMemories, extractAndStoreMemories, type ClientMemoryMap } from '@/lib/ai/memory-service';
import { getVisitorMemories, extractAndStoreVisitorMemories, touchVisitorMemory, normalizeVisitorPhone, normalizeVisitorEmail, type VisitorIdentityType } from '@/lib/ai/memory-service';
import { resolveClientTenant } from '@/lib/client/resolveClientTenant';
import {
  describeTenantPromptProfileFailure,
  loadTenantPromptProfile,
  type TenantPromptProfile,
} from '@/core/tenant/prompt-profile';
import { logPlatformAction, persistChatMessage } from '@/lib/audit/platform-logger';
import {
  resolveActiveTools,
  INTEGRATION_TOOL_BY_NAME,
  FunctionCallSchema,
  type ToolDefinition,
} from '@/lib/ai/tools/integration-tools';
import { executeIntegrationTool } from '@/lib/ai/tools/integration-executors';
import { lookupDefinition, buildDefinitionResponse } from '@/lib/ai/definition-knowledge-base';
import { assistantName } from '@/config/platform-brand';

// ──────────────────────────── Types & Schemas ───────────────────────────

/**
 * Outbound response shape returned to the client surface.
 *
 * Mirrors the contract consumed by `useZeederVoice` (`data.actionType`,
 * mapped via `ACTION_TYPE_TO_ZEEDER_ID`) so no hook-side changes are required.
 */
export interface ClientCommandResponse {
  /** Whether the command was resolved to a dispatchable surface action. */
  success: boolean;
  /** The resolved SYSTEM_* / client action type. */
  actionType: string;
  /** Optional target identifiers (always empty for client-scoped actions). */
  targetIds?: string[];
  /** The payload to forward to the client dispatcher. */
  payload: Record<string, unknown>;
  /** Human-readable summary for TTS / UI feedback. */
  summary: string;
  /** Human-readable error message if `success` is false. */
  error?: string;
  /**
   * Studio test chat only: the thread the server counts this test chat's
   * turns in. The test chat sends it back on its next message; null means
   * the next message starts a new test chat.
   */
  testThreadId?: string | null;
}

/** The model behind the console assistant and the Studio's test chat. */
const CLIENT_COMMAND_MODEL = 'openai/gpt-oss-20b';

const CommandRequestSchema = z.object({
  text: z.string().min(1).max(2000),
  actionId: z.string().optional(),
  payload: z.record(z.unknown()).optional().default({}),
  currentPath: z.string().optional(),
  tenantId: z.string().min(1).max(200).optional(),
  testMode: z.boolean().optional().default(false),
  isTestDrive: z.boolean().optional().default(false),
  draftBrandName: z.string().optional(),
  draftVibe: z.string().optional(),
  draftPersona: z.string().optional(),
  /** Studio test chat: the thread id the previous test turn returned. */
  testThreadId: z.string().max(64).nullish(),
  context: z
    .object({
      clientProfileId: z.string().optional(),
      activeView: z.string().optional(),
      clientMemories: z.record(z.string()).optional(),
      surface: z.string().optional(),
      // Echoed offer token from the previous turn (see PendingNavOffer).
      // Symbolic only — the server never trusts a client-supplied href.
      pendingNav: z
        .object({
          offerId: z.string().max(64),
          expiresAt: z.number(),
        })
        .optional(),
    })
    .optional(),
});

/**
 * Live, unsaved Studio overrides carried by a `testMode` request. The route
 * layers these over the saved profile when constructing the LLM system prompt
 * so the user can "test drive" an unsaved persona/brand before committing it.
 */
interface PreviewDraft {
  brandName?: string;
  vibe?: string;
  persona?: string;
}

// ──────────────────────────── Surface Mapping ───────────────────────────

/**
 * Inverse map: ZEEDER action id → client-surface SYSTEM_* action type.
 *
 * `useZeederVoice` reads `data.actionType` and reverses this map to dispatch
 * through `ZeederContext`. Only the client-safe intents are exposed.
 */
const ACTION_ID_TO_SYSTEM_TYPE: Record<string, string> = {
  updateBranding: 'SYSTEM_UPDATE_BRANDING',
  ai_update_persona: 'SYSTEM_UPDATE_PERSONA',
  ai_manage_memory: 'SYSTEM_MANAGE_MEMORY',
  ai_publish_studio_draft: 'SYSTEM_PUBLISH_DRAFT',
  fetchTelemetry: 'SYSTEM_TELEMETRY',
  toggleAgent: 'SYSTEM_TOGGLE_AGENT',
  navigate: 'SYSTEM_NAVIGATE',
};

/**
 * Client-scoped help/option intents. Broadened to the reseller route's set so
 * the client surface resolves help deterministically without a Groq round-trip.
 */
/**
 * Pure capability/help questions that resolve to a canned `SYSTEM_HELP` block.
 * Deliberately narrow: it must NOT match educational "how do / how to / where
 * is" queries — those are informational and must reach the LLM so it can return
 * a page-aware, step-by-step UI guide (see DYNAMIC PAGE CONTEXT RULE).
 */
const CLIENT_HELP_INTENT_REGEX =
  /^(what can you do|help|list commands|list capabilities|what are my options|capabilities|commands|what commands|show commands|show help|show capabilities|what can i do|how does this work|what are the commands|what should i say|what can i say)/i;

/**
 * Definition / terminology queries ("what is this portal", "explain a signal",
 * "what are the platform features", "what is a widget body"). These are
 * definitional/FAQ-style, NOT how-to guidance. Routed to semantic fallback
 * with definitionQuery=true to enable knowledge-base lookup before the LLM
 * round-trip (caching FAQ answers). Normalized matching strips punctuation.
 * Narrow pattern to avoid matching educational "what is the color picker"
 * (which is a how-to, not a definition).
 */
const CLIENT_DEFINITION_INTENT_REGEX =
  /^(what is|what are|explain|define|tell me|can you explain|can you tell me)\s+(?:the\s+)?(?:this\s+)?(a\s+)?(signal|feature|portal|capability|integration|widget|widget\s+body|platform|system|branding|persona|ai|assistant)/i;

/**
 * Informational / how-to queries ("how do I upload my logo", "where is the
 * color picker", "help me with the header text"). These are educational, not
 * capability listings, so they bypass the static `SYSTEM_HELP` block and are
 * forwarded to the LLM (`runSemanticFallback`) where the active-page context
 * rule produces a live on-screen guide from the hydrated system prompt.
 */
const CLIENT_INFORMATIONAL_INTENT_REGEX =
  /(^|\b)(how do|how to|how can i|where is|where can i|can you show me|show me how|help me with|help me set up|guide me|walk me through|explain|what is|what are|tell me about)/i;

/**
 * Unambiguous "teach me" phrasings.
 *
 * These are requests for INSTRUCTIONS about a control, not requests to open a
 * viewport — "show me how to change the header" must reach the LLM for a
 * step-by-step guide even though it contains the word "header" (Branding).
 *
 * This is the narrow guard that lets the deterministic navigation branch sit
 * BEFORE {@link CLIENT_INFORMATIONAL_INTENT_REGEX} (so "where is my CRM"
 * navigates) without stealing how-to questions from the LLM. Note that
 * "where is" is deliberately absent here: "where is the color picker" resolves
 * to no viewport and therefore falls through to the informational branch
 * anyway, while "where is my CRM" resolves to Integrations and navigates.
 */
const CLIENT_HOWTO_INTENT_REGEX =
  /(how do|how to|how can i|how would i|show me how|help me with|help me set up|walk me through|guide me|tell me how)/i;

/**
 * Persona-page navigation intent. Matches explicit "go to / open / show / take
 * me to the persona" phrasing (page/settings/configurations/tab/view) WITHOUT
 * requiring a concrete mode ("sales"/"concierge"). This is distinct from
 * `hasPersonaModeIntent` (which needs a change verb to avoid false positives on
 * educational mentions). Pure navigation ("open the persona page") must resolve
 * deterministically to the unified Studio dashboard — where Branding and Persona
 * are co-located sibling viewports — exactly like the branding navigation path.
 *
 * A negative lookahead on the mode keywords ("sales"/"concierge") keeps mode
 * directives ("switch persona to concierge") on the `hasPersonaModeIntent`
 * path so the `aiPersona.personaMode` payload is still injected.
 */
const CLIENT_PERSONA_NAV_INTENT_REGEX =
  /\b(open|show|take|go|navigate|visit|jump|get|load|display|access|launch)\b(?!.*\b(sales|concierge)\b).{0,25}\b(persona|ai persona|persona settings|persona configurations|persona tab|persona view|persona page)\b/i;

/**
 * Identity questions ("what is your name", "who are you") must always resolve
 * deterministically to the assistant's own name (see PLATFORM_BRAND.assistant). We short-circuit the
 * LLM here so a flaky model can never dodge the identity contract with a
 * non-naming reply (e.g. "I'm happy to share my name with you.").
 */
const CLIENT_IDENTITY_INTENT_REGEX =
  /(who\s+(?:are|re)\s+(?:you|u)\b)|(what(?:'s| is|\s+is)?\s+(?:your|ur|the)?\s*name\b)|(?:tell me\s+)?your\s+name\b|(your\s+identity\b)|(what\s+is\s+your\s+identity\b)/i;

const CLIENT_DISARM_INTENT_REGEX =
  /^(stop|cancel|never\s?mind|forget\s?it|end|goodbye|no\s?thanks|that'?s\s?all|nevermind|nvm|abort|quit|close|hang\s?up)/i;


/**
 * Concrete, dispatchable example utterances surfaced in the `SYSTEM_HELP`
 * summary. Intentionally excludes help synonyms (e.g. "List capabilities")
 * which would re-match `CLIENT_HELP_INTENT_REGEX` and create a repeat loop.
 */
const HELP_VOICE_EXAMPLES = ['Update my branding', 'Show my telemetry'];

/**
 * Static product catalog (USD + ZAR) used for resilient, offline-safe
 * answers when the LLM is unavailable. Mirrors the prompt-builder catalog so
 * informational add-on questions ("What is smart booking?") always return a
 * rich, correctly-priced reply even if the Groq call throws.
 */
interface ProductAddon {
  match: RegExp;
  name: string;
  value: string;
  setupUsd: number;
  setupZar: number;
  monthlyUsd: number;
  monthlyZar: number;
}

const PRODUCT_ADDONS: ProductAddon[] = [
  {
    match: /(smart\s?booking|calendar\s?sync|book|appointment|schedul)/i,
    name: 'Smart Booking & Calendar Sync',
    value: 'let the AI concierge book appointments directly into your calendar.',
    setupUsd: 199, setupZar: 3250, monthlyUsd: 39, monthlyZar: 640,
  },
  {
    match: /(live\s?inventory|inventory|commerce|catalog|stock|product\s?avail)/i,
    name: 'Live Inventory & Commerce',
    value: 'surface live stock and product availability inside every conversation.',
    setupUsd: 299, setupZar: 4900, monthlyUsd: 69, monthlyZar: 1130,
  },
  {
    match: /(crm|lead\s?sync|hubspot|salesforce|pipeline)/i,
    name: 'CRM Lead Sync',
    value: 'auto-push qualified leads and transcripts into your CRM pipeline.',
    setupUsd: 149, setupZar: 2450, monthlyUsd: 29, monthlyZar: 480,
  },
  {
    match: /(vector|knowledge\s?base|rag|rag|faq|manual|pdf|embed)/i,
    name: 'Vector Knowledge-Base',
    value: 'train the assistant on your manuals, policies, and FAQs via PDF uploads.',
    setupUsd: 249, setupZar: 4100, monthlyUsd: 49, monthlyZar: 800,
  },
  {
    match: /(whatsapp|sms|handover|messaging|multi.?channel)/i,
    name: 'WhatsApp / SMS Handover',
    value: 'hand off web chat conversations to WhatsApp or SMS without losing context.',
    setupUsd: 149, setupZar: 2450, monthlyUsd: 39, monthlyZar: 640,
  },
];

/**
 * Build a rich, on-brand reply for an add-on question from the static catalog,
 * used as a fallback when the LLM is unreachable. Returns null when the text
 * does not appear to be about an add-on (so other fallbacks can apply).
 */
function buildLocalAddonAnswer(text: string): string | null {
  for (const addon of PRODUCT_ADDONS) {
    if (addon.match.test(text)) {
      const setup = '\u0024' + addon.setupUsd + ' / R' + addon.setupZar.toLocaleString('en-ZA');
      const monthly = '\u0024' + addon.monthlyUsd + ' / R' + addon.monthlyZar.toLocaleString('en-ZA');
      return (
        addon.name + ' lets ' + addon.value + ' ' +
        'Pricing: a once-off setup of ' + setup + ' and a monthly recurring fee of ' + monthly + '. ' +
        'Your Reseller can also activate and set up these premium integrations directly on your behalf — ' +
        'just head to the "Integrations" tab in your Studio dashboard to configure it.'
      );
    }
  }
  return null;
}

/**
 * Capability labels surfaced for a client `SYSTEM_HELP` response.
 *
 * Iterates the client registry, projecting each `ClientSystemItem` to its
 * `label`, and strictly bypasses `requiresAuth` items so no higher-privilege
 * surface is advertised. `brandingCapabilities` is stripped entirely (always {}).
 */
function buildClientCapabilities(): string[] {
  return Object.values(CLIENT_SYSTEM_REGISTRY)
    .flat()
    .filter((item: ClientSystemItem) => !item.requiresAuth)
    .map((item: ClientSystemItem) => item.label);
}

/**
 * Grouped CRM lifecycle counts for the tenant_appointments table.
 *
 * Three buckets mirror the CRM statuses the dashboard exposes as filter tabs:
 * `new` covers LEAD (canonical) + the defensive NEW legacy value, `contacted`
 * and `archived` are terminal CRM states per
 * `20261007000001_tenant_appointments_crm_statuses.sql`. `total` is the sum of
 * the three (CRM rows only — AVAILABLE/RESERVED/CONFIRMED are booking-slot
 * rows, not leads).
 */
export interface AppointmentStatusCounts {
  new: number;
  contacted: number;
  archived: number;
  total: number;
}

/** Zero-valued counts, used as the degrade-to state on any query failure. */
const ZERO_COUNTS: AppointmentStatusCounts = { new: 0, contacted: 0, archived: 0, total: 0 };

/**
 * Count tenant_appointments rows grouped by CRM status for the resolved tenant.
 *
 * Runs three exact head-counts in parallel (`head: true` transfers no rows).
 * Each degrades to 0 with a warning so a transient DB error never blocks the
 * conversational pipeline — the caller still gets a (possibly understated)
 * briefing rather than an exception.
 */
async function countAppointmentStatuses(
  tenantId: string | null,
): Promise<AppointmentStatusCounts> {
  if (!tenantId) return { ...ZERO_COUNTS };
  try {
    const headCount = () =>
      supabaseAdmin
        .from('tenant_appointments')
        .select('id', { count: 'exact', head: true })
        .eq('tenant_id', tenantId);

    const [newRes, contactedRes, archivedRes] = await Promise.all([
      headCount().in('status', ['LEAD', 'NEW']),
      headCount().eq('status', 'CONTACTED'),
      headCount().eq('status', 'ARCHIVED'),
    ]);

    const newCount = newRes.error ? 0 : (newRes.count ?? 0);
    const contacted = contactedRes.error ? 0 : (contactedRes.count ?? 0);
    const archived = archivedRes.error ? 0 : (archivedRes.count ?? 0);

    if (newRes.error) console.warn('[process-command] count new leads error:', newRes.error.message);
    if (contactedRes.error) console.warn('[process-command] count contacted error:', contactedRes.error.message);
    if (archivedRes.error) console.warn('[process-command] count archived error:', archivedRes.error.message);

    return {
      new: newCount,
      contacted,
      archived,
      total: newCount + contacted + archived,
    };
  } catch (err) {
    console.warn('[process-command] countAppointmentStatuses unexpected error:', err);
    return { ...ZERO_COUNTS };
  }
}

/**
 * Build the executive briefing for an appointment-count query.
 *
 * Speaks to the business owner as their admin assistant: a crisp status line
 * with the exact grouped counts, no customer-facing "book an appointment"
 * prompt, and — when there is something to review — an offer to navigate to
 * the dashboard. The offer is tokenized (see `pendingNav`) so a follow-up
 * "yes please" can be resolved deterministically on the next turn.
 */
function buildAppointmentCountSummary(counts: AppointmentStatusCounts): string {
  if (counts.total > 0) {
    const plural = counts.total === 1 ? '' : 's';
    return (
      `Sure, you have ${counts.total} appointment${plural}: ` +
      `${counts.new} new, ${counts.contacted} contacted, ${counts.archived} archived. ` +
      'Would you like me to take you there to review them?'
    );
  }
  return "Sure, you don't have any appointments yet — your queue is empty.";
}

/**
 * Symbolic, expiring "offer token" attached to an appointment-count response.
 *
 * The server issues `offerId` (a symbolic key, NEVER a URL) plus `expiresAt`
 * on its own clock. The client hook relays the token back inside
 * `context.pendingNav` on the next turn; the confirmation branch then rebuilds
 * the href from a server-side constant, so a forged token can at worst
 * navigate to a page the user could request directly.
 */
interface PendingNavOffer {
  offerId: string;
  expiresAt: number;
}

/** Offer TTL: one conversational beat — a stale "yes" cannot fire much later. */
const PENDING_NAV_TTL_MS = 120_000;

/** Allowlisted offer ids → their server-owned navigation target. */
const PENDING_NAV_TARGETS: Record<string, { tab: string; href: string }> = {
  appointments: { tab: 'appointments', href: '/client/dashboard/appointments' },
};

function buildPendingNavOffer(): PendingNavOffer {
  return { offerId: 'appointments', expiresAt: Date.now() + PENDING_NAV_TTL_MS };
}

/**
 * Anchored affirmative set for confirming a pending offer ("yes please",
 * "sure", "go ahead" …). Deliberately a FULL match so compound utterances
 * ("yes and also change my branding") fall through to the normal pipeline
 * instead of being hijacked by the confirmation branch.
 */
const CLIENT_AFFIRM_INTENT_REGEX =
  /^(?:yes(?:\s+please|\s+yeah|\s+ya)?|yeah|yep|yup|sure|ok(?:ay)?|absolutely|definitely|please do|go ahead|do it|sure thing|take\s+me\s+there|take\s+me\s+to\s+it)[.!?]*\s*$/i;

/**
 * Render the active integration tools as an injection-safe "available
 * functions" contract appended to the system prompt. The LLM is instructed to
 * emit a `functionCall` object inside its JSON response when it decides to use
 * one. This avoids the Groq `tools` + `response_format: json_object`
 * incompatibility while keeping the tool surface dynamic and client-scoped.
 *
 * Returns an empty string when no integrations are active, so the prompt is
 * unchanged for tenants without integrations (no routing regression).
 */
function buildIntegrationToolsPrompt(tools: ToolDefinition[]): string {
  if (tools.length === 0) return '';
  const blocks = tools.map((tool) => {
    const params = Object.entries(tool.parameters)
      .map(([key, p]) => `      - "${key}" (${p.type}): ${p.description}`)
      .join('\n');
    return [
      `   - ${tool.name}: ${tool.description}`,
      `     Parameters:`,
      params,
    ].join('\n');
  });
  return [
    '',
    '=== AVAILABLE INTEGRATION FUNCTIONS ===',
    'If the user request clearly matches an integration function below, respond with a `functionCall` object (in addition to the standard `actionType`/`summary`) like:',
    '   { "actionType": "CLIENT_NOP", "summary": "...", "functionCall": { "name": "<function>", "arguments": { ... } } }',
    'Only emit `functionCall` for functions listed here and only when the user explicitly asks for that capability. Do not invent functions.',
    ...blocks,
  ].join('\n');
}

/**
 * Safely extract a `functionCall` from the LLM's parsed JSON response.
 * Returns null when absent or invalid so the pipeline degrades gracefully.
 */
function parseFunctionCall(
  parsed: Record<string, unknown>,
): { name: string; arguments: Record<string, unknown> } | null {
  const raw = parsed.functionCall;
  if (!raw || typeof raw !== 'object') return null;
  const result = FunctionCallSchema.safeParse(raw);
  return result.success ? result.data : null;
}

/**
 * Tier 2 "Pivot & Pull" behavioral contract for the semantic fallback layer.
 *
 * The conversational system prompt is now built dynamically and injection-safe
 * by `buildSystemPrompt` (from `@/lib/ai/system-prompt-builder`) inside
 * `runSemanticFallback`, which hydrates it from the server-resolved tenant's
 * live branding/config. The prompt is strictly client-scoped: it enumerates
 * the portal's real capabilities and forbids any reseller/administrative
 * concept, so the LLM can never escalate or leak a higher-privilege surface.
 */

/**
 * Booking intent. Matches "book / appointment / schedule / reserve / reschedule"
 * so the utterance is routed to the semantic fallback where the LLM extracts
 * structured fields (firstName, phone, treatment, …) into a SYSTEM_BOOKING_CAPTURE
 * payload. Kept broad + intent-level; the actual field capture is the LLM's job.
 */
const CLIENT_BOOKING_INTENT_REGEX =
  /(book|booking|appointment|schedule|reschedule|reserve|slot)/i;

/**
 * Defense-in-depth booking-recovery signals, used ONLY when the LLM round-trip
 * fails (Groq `json_validate_failed` thrown by the json_object response format,
 * a network error, or unparseable output). If the raw utterance still carries a
 * booking intent AND a phone number, the lead is recovered deterministically
 * from free text instead of being dropped into a dead-end CLIENT_NOP.
 */
const BOOKING_FALLBACK_INTENT_RE = /book|appointment|schedule|reserve/i;
const PHONE_FALLBACK_RE = /\+?[\d\s\-()]{10,}/;

/**
 * Navigation intent for the Appointment Requests dashboard
 * (/client/dashboard/appointments). Matches explicit "show me my
 * appointments", "open my leads", "take me to appointment requests", etc.
 *
 * Deliberately reuses the same verb set as {@link hasNavigationIntent} but
 * narrows the target to appointment/lead vocabulary. It MUST run BEFORE the
 * booking-intent check: both regexes contain the word "appointment", so
 * without this deterministic branch "open my appointments" would be captured
 * by the booking path and routed to the LLM as a booking capture.
 *
 * A booking-verb guard (`book`/`schedule`/`reserve`/`reschedule`) excludes
 * hybrid phrasings like "take me to book an appointment", letting those fall
 * through to the booking intent instead.
 */
const CLIENT_APPOINTMENT_NAV_TARGET_REGEX =
  /\b(?:appointments?|appointment\s+requests?|leads?|lead\s+requests?)\b/i;

/**
 * Data-query intent for appointment lead counts. Matches "do I have any new
 * appointments?", "how many new leads do I have?", "any new appointment
 * requests?". Narrow by construction: it requires BOTH a query phrase AND an
 * appointment/lead noun, so generic chatter ("any news?") never hijacks it.
 *
 * The gap between the query phrase and the noun uses `.{0,40}` (any char,
 * including word chars like "new") rather than `[^\w]{0,40}` (non-word only):
 * "how many NEW leads" must match, and "new" is composed of word chars.
 */
const CLIENT_APPOINTMENT_QUERY_INTENT_REGEX =
  /\b(?:how many|do i have|any new|are there)\b.{0,40}\b(?:appointments?|leads?|appointment\s+requests?|lead\s+requests?)\b/i;

/** True when the utterance names the appointments/leads dashboard. */
function hasAppointmentTarget(text: string): boolean {
  return CLIENT_APPOINTMENT_NAV_TARGET_REGEX.test(text);
}

/** True when the utterance contains an explicit booking verb. */
function hasBookingVerb(text: string): boolean {
  return /\b(book|schedule|reserve|reschedule)\b/i.test(text);
}

/**
 * Allowed actionTypes the semantic fallback may surface. Anonymous callers are
 * restricted to plain conversation + the visitor-facing help line + booking
 * capture. Authenticated clients additionally get branding / telemetry (their
 * own config, mutated only by themselves) — but NEVER integration functionCalls
 * (those are gated separately for anon below).
 */
function allowedActions(publicSurface: boolean): Set<string> {
  return publicSurface
    ? new Set(['CLIENT_NOP', 'SYSTEM_HELP', 'SYSTEM_BOOKING_CAPTURE', 'SYSTEM_EXPLAIN'])
    : new Set([
        'CLIENT_NOP',
        'SYSTEM_UPDATE_BRANDING',
        'SYSTEM_UPDATE_PERSONA',
        'SYSTEM_MANAGE_MEMORY',
        'SYSTEM_PUBLISH_DRAFT',
        'SYSTEM_TELEMETRY',
        'SYSTEM_TOGGLE_AGENT',
        'SYSTEM_NAVIGATE',
        'SYSTEM_HELP',
        'SYSTEM_BOOKING_CAPTURE',
        'SYSTEM_EXPLAIN',
      ]);
}

// ──────────────────────────── Intent Parsing ────────────────────────────

/**
 * Simple keyword-to-actionId mapping for client intents.
 *
 * @param text - The user's natural-language input.
 * @returns A resolved action id, or null if no action matches.
 */
function parseIntent(text: string): ZeederActionId | null {
  const lower = text.toLowerCase().trim();

  // ── updateBranding ───────────────────────────────────────────────────
  if (
    /(update|change|set|apply)\s.*(brand|theme|color|logo|styl)/i.test(lower) ||
    /branding/i.test(lower)
  ) {
    return 'updateBranding';
  }

  // ── toggleAgent ──────────────────────────────────────────────────────
  if (/(enable|disable|toggle|activate|deactivate)\s+(?:the\s+)?(agent|ai)/i.test(lower)) {
    return 'toggleAgent';
  }

  // ── fetchTelemetry ───────────────────────────────────────────────────
  // "analytics" is deliberately here and NOT in the navigate branch: there is
  // no analytics page on the client surface, so an analytics request must
  // resolve to the telemetry action rather than a 404 route.
  if (/(telemetry|metrics|health|status|performance|stats|signal|analytics|insights)/i.test(lower)) {
    return 'fetchTelemetry';
  }

  // ── navigate ─────────────────────────────────────────
  // Matches explicit navigation intents to client dashboard tabs.
  // The target alternation is deliberately broader than the four tab names so
  // everyday synonyms ("open my faq", "where do I find my crm") classify as
  // navigation instead of falling through to the LLM. The concrete viewport is
  // resolved by `resolveNavigationTarget` in the POST handler — this branch
  // only decides WHETHER this is a navigation.
  const NAV_VERB = '(?:go to|navigate to|open|show|take me to|jump to|switch to|move to|visit|head to|where is)';
  const NAV_TARGET =
    '(?:branding|brand|logo|logo\\s*url|colou?rs?|theme|styling|persona|tone|voice|knowledge|knowledge\\s*base|faq|faqs|polic(?:y|ies)|training|manuals?|documents?|articles|playbooks?|integrations?|crm|booking|calendar\\s*sync|inventory|commerce|whatsapp|sms|handover|webhooks?|analytics|studio|dashboard|main\\s*page|overview|home|main\\s+dashboard)';
  if (
    new RegExp(`${NAV_VERB}\\b.{0,40}\\b${NAV_TARGET}\\b`, 'i').test(lower) ||
    new RegExp(`^${NAV_VERB}\\s+${NAV_TARGET}`, 'i').test(lower)
  ) {
    return 'navigate';
  }

  // ── ai_manage_memory ───────────────────────────────────────────────────
  if (/(remember|add\s+(?:a\s+)?memory|delete\s+(?:a\s+)?memory|search\s+(?:my\s+)?memories|find\s+(?:a\s+)?memory)/i.test(lower)) {
    return 'ai_manage_memory';
  }

  // ── ai_publish_studio_draft ────────────────────────────────────────────
  if (/(publish\s+(?:my\s+)?changes|commit\s+(?:my\s+)?draft|go\s+live|publish)/i.test(lower)) {
    return 'ai_publish_studio_draft';
  }

  // ── Persona mode directive ──────────────────────────────────────────
  // A persona-mode switch resolves at Tier 1 (deterministic, no LLM
  // round-trip) by riding the existing `updateBranding` action. The resolved
  // mode is injected into the response payload in the POST handler, where
  // `useZeederVoice` intercepts it and dispatches `UPDATE_PERSONA`.
  if (extractPersonaMode(text)) {
    return 'updateBranding';
  }

  return null;
}

// ──────────────────────────── Route Handler ─────────────────────────────

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest): Promise<NextResponse<ClientCommandResponse>> {
  // ── Sign-in (server-authoritative) ──────────────────────────────────
  // A console route: only a signed-in user may call it, and each user is
  // limited like every other console route that reaches the model. The
  // public widget talks to /api/widget/chat/process instead.
  const gate = await gateSignedInAiRoute('client-command');
  if (!gate.ok) {
    return NextResponse.json(
      failure(
        gate.status === 401 ? 'Please sign in to use the assistant.' : 'Too many requests, please slow down.',
        gate.error,
      ),
      { status: gate.status },
    );
  }
  const userId = gate.userId;

  // ── Parse & Validate (Zod gates malformed bodies) ───────────────────
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json(failure('Invalid request body.', 'Malformed JSON.'), { status: 400 });
  }

  let parsed: z.infer<typeof CommandRequestSchema>;
  try {
    parsed = CommandRequestSchema.parse(raw);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Invalid request parameters.';
    // `rawBody` is the client's VERBATIM request payload and can contain PII
    // (name, email, phone). Field paths and codes are enough to diagnose a
    // schema mismatch, so the payload itself is dev-only.
    if (process.env.NODE_ENV !== 'production') {
      console.error('[CLIENT_PROCESS_COMMAND] Schema validation failed:', {
        message,
        rawBody: JSON.stringify(raw).substring(0, 200),
        error: err,
      });
    }
    return NextResponse.json(failure('Invalid request parameters.', message), { status: 400 });
  }

  // The Studio's test chat of the widget. It answers as the live widget
  // would (public surface: no console tools, no tenant changes), it is
  // always a test (nothing is saved and no lead is written), and each test
  // turn counts against the account like a visitor turn on the live widget.
  const publicSurface = parsed.context?.surface === 'chat-widget-embed';
  const testMode = publicSurface || parsed.testMode === true || parsed.isTestDrive === true;

  // ── Tenant (the user must be able to reach it) ──────────────────────
  const supabase = await createAuthClient();
  const tenant = await resolveCommandTenant(supabase, userId, parsed.tenantId);
  if (!tenant.ok) {
    return NextResponse.json(failure(tenant.summary, tenant.error), { status: tenant.status });
  }
  const tenantId = tenant.tenantId;

  // ── Studio test chat: count the turn before anything answers ────────
  let testTurn: TestTurnMeter | null = null;
  if (publicSurface) {
    let turn: WidgetTurn;
    try {
      turn = await beginWidgetTurn(tenantId, parsed.testThreadId ?? null, clientIp(request));
    } catch (err) {
      console.error('[process-command] test chat turn not started:', err instanceof Error ? err.message : err);
      return NextResponse.json(
        failure('The test chat is unavailable right now. Please try again shortly.', 'Usage unavailable'),
        { status: 503 },
      );
    }
    if (!turn.ok) {
      return NextResponse.json(testTurnRefusal(turn), { status: turn.mode === 'thread_limit' ? 429 : 200 });
    }
    testTurn = { turn, tenantId, served: true };
  }

  const response = await answerCommand({ parsed, userId, tenantId, supabase, publicSurface, testMode, testTurn });
  if (!testTurn) return response;
  return finishTestTurn(response, testTurn, request.nextUrl.origin);
}

// ──────────────────────────── Access & Metering ──────────────────────────

function failure(summary: string, error: string): ClientCommandResponse {
  return { success: false, actionType: 'CLIENT_NOP', targetIds: [], payload: {}, summary, error };
}

type CommandTenant =
  | { ok: true; tenantId: string }
  | { ok: false; status: 403 | 404; summary: string; error: string };

/**
 * The tenant a command runs against.
 *
 * A caller that names a tenant (the reseller console's Studio names the
 * client it is editing) gets it only when the database says the user can
 * reach it: a member of the tenant's billing account, or staff of its
 * reseller (public.user_can_access_tenant). Otherwise the tenant is the one
 * the client console has open for the user (public.resolve_client_tenant).
 */
async function resolveCommandTenant(
  supabase: SupabaseClient,
  userId: string,
  requested: string | undefined,
): Promise<CommandTenant> {
  const key = requested?.trim();
  if (key) {
    const tenant = await getTenantBySlug(key, supabaseAdmin);
    if (!tenant) {
      return { ok: false, status: 404, summary: "I couldn't find that client.", error: 'Unknown tenant' };
    }
    if (!(await userCanAccessTenant(userId, tenant.id))) {
      return {
        ok: false,
        status: 403,
        summary: "You don't have access to this client.",
        error: 'You do not have access to this tenant',
      };
    }
    return { ok: true, tenantId: tenant.id };
  }

  const { data } = await resolveClientTenant(supabase);
  if (!data) {
    return {
      ok: false,
      status: 404,
      summary: 'There is no client account open for you yet.',
      error: 'No tenant for this user',
    };
  }
  return { ok: true, tenantId: data };
}

type ChatTurn = Extract<WidgetTurn, { ok: true }>;
type RefusedTurn = Extract<WidgetTurn, { ok: false }>;

/** A Studio test chat turn, counted like a visitor turn on the live widget. */
interface TestTurnMeter {
  turn: ChatTurn;
  tenantId: string;
  /**
   * False when the reply is the assistant's stand-in after the model could
   * not answer; such a turn is not counted as a conversation.
   */
  served: boolean;
}

/** What the test chat says when the live widget would not have chatted. */
function testTurnRefusal(turn: RefusedTurn): ClientCommandResponse {
  switch (turn.mode) {
    case 'lead_form':
      return {
        ...failure(
          'This account has used all its conversations for this period, so the live widget is showing visitors the contact form instead of chatting.',
          'No conversations left',
        ),
        testThreadId: turn.threadId,
      };
    case 'thread_cap':
      // The live widget stops a chat at its turn limit; the next test
      // message starts a new test chat.
      return {
        ...failure(
          'This test chat reached its message limit. Your next message starts a new test chat.',
          'Chat turn limit reached',
        ),
        testThreadId: null,
      };
    case 'thread_limit':
      return {
        ...failure(
          "You've started the most test chats allowed for today. Please try again tomorrow.",
          'Daily chat limit reached',
        ),
        testThreadId: null,
      };
  }
}

/** Logs what a test turn cost to serve, like the live widget does. */
async function logTestTurnCost(meter: TestTurnMeter, completion: Groq.Chat.ChatCompletion): Promise<void> {
  const usage = completion.usage;
  try {
    await logUsageCost({
      account_id: meter.turn.accountId,
      tenant_id: meter.tenantId,
      conversation_id: meter.turn.threadId,
      turn_index: meter.turn.turnIndex,
      model: completion.model || CLIENT_COMMAND_MODEL,
      prompt_tokens: usage?.prompt_tokens ?? null,
      cached_tokens: usage?.prompt_tokens_details?.cached_tokens ?? null,
      completion_tokens: usage?.completion_tokens ?? null,
      reasoning_tokens: usage?.completion_tokens_details?.reasoning_tokens ?? null,
      tts_characters: null,
      stt_seconds: null,
    });
  } catch (err) {
    console.error('[process-command] test turn cost not logged:', err instanceof Error ? err.message : err);
  }
}

/**
 * Counts a served test turn as a conversation (the same record_usage call
 * the live widget makes, with the 80% and 100% usage emails), and hands the
 * test chat its thread id for the next turn.
 */
async function finishTestTurn(
  response: NextResponse<ClientCommandResponse>,
  meter: TestTurnMeter,
  appOrigin: string,
): Promise<NextResponse<ClientCommandResponse>> {
  let body: ClientCommandResponse;
  try {
    body = (await response.clone().json()) as ClientCommandResponse;
  } catch {
    return response;
  }

  if (response.ok && body.success !== false && meter.served && meter.turn.accountId) {
    try {
      const result = await recordUsage({
        accountId: meter.turn.accountId,
        tenantId: meter.tenantId,
        metric: 'conversation',
        quantity: 1,
        conversationKey: meter.turn.conversationKey,
      });
      if (result.alert) {
        scheduleUsageAlert({ accountId: meter.turn.accountId, metric: 'conversation', alert: result.alert, appOrigin });
      }
    } catch (err) {
      console.error('[process-command] test turn usage not recorded:', err instanceof Error ? err.message : err);
    }
  }

  return NextResponse.json({ ...body, testThreadId: meter.turn.threadId }, { status: response.status });
}

// ──────────────────────────── Command Handling ───────────────────────────

interface CommandContext {
  parsed: z.infer<typeof CommandRequestSchema>;
  userId: string;
  tenantId: string;
  supabase: SupabaseClient;
  publicSurface: boolean;
  testMode: boolean;
  testTurn: TestTurnMeter | null;
}

async function answerCommand(ctx: CommandContext): Promise<NextResponse<ClientCommandResponse>> {
  const { parsed, userId, tenantId, supabase, publicSurface, testMode, testTurn } = ctx;
  const {
    text,
    actionId: rawActionId,
    payload: payloadOverrides,
    currentPath,
    draftBrandName,
    draftVibe,
    draftPersona,
  } = parsed;

  const previewDraft: PreviewDraft = {};
  if (draftBrandName) previewDraft.brandName = draftBrandName;
  if (draftVibe) previewDraft.vibe = draftVibe;
  if (draftPersona) previewDraft.persona = draftPersona;

  // Tests and the Studio's test chat persist nothing to chat_messages /
  // platform_actions, and the public surface never mutates tenant config.
  async function tryPersistCommand(
    response: ClientCommandResponse,
    actionType: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    if (testMode || publicSurface) return;
    try {
      await persistChatMessage(supabase, tenantId, userId, text, {
        actionType: response.actionType,
        summary: response.summary,
      });
      if (!['CLIENT_NOP', 'SYSTEM_HELP'].includes(actionType)) {
        await logPlatformAction({
          supabase,
          tenantId,
          userId,
          actionId: actionType,
          params: payload,
          result: response.payload,
          surface: 'client',
        });
      }
    } catch (err) {
      console.error('[process-command] Persistence error:', err);
    }
  }

  // ── Resolve actionId ────────────────────────────────────────────────
  let resolvedActionId: ZeederActionId | null = null;

  if (rawActionId) {
    if (isZeederActionId(rawActionId)) {
      resolvedActionId = rawActionId;
    } else {
      return NextResponse.json(
        {
          success: false,
          actionType: 'CLIENT_NOP',
          targetIds: [],
          payload: {},
          summary: `Unknown action "${rawActionId}".`,
          error: `"${rawActionId}" is not a registered action.`,
        },
        { status: 400 },
      );
    }
  } else {
    resolvedActionId = parseIntent(text);
  }

  // ── Persona-page navigation → deterministic Studio navigation ─────────
  // BLOCKED for anonymous visitors: this resolves to SYSTEM_UPDATE_BRANDING,
  // a tenant-config mutation no public embed caller may trigger.
  if (!publicSurface && CLIENT_PERSONA_NAV_INTENT_REGEX.test(text.trim())) {
    // The Persona viewport is a distinct route on the unified Studio dashboard
    // (/client/dashboard/studio/persona). Rather than asking the user to click
    // the tab manually, always navigate them there by returning the navigation
    // action with an explicit `tab: 'persona'` payload. The voice hook reads
    // this and router.push()es to the persona route directly.
    const data: ClientCommandResponse = {
      success: true,
      actionType: 'SYSTEM_UPDATE_BRANDING',
      targetIds: [],
      payload: { ...payloadOverrides, tab: 'persona' },
      summary:
        "You got it—I've got your AI Persona settings open, so you can fine-tune its voice, tone, and behavior right here.",
    };
    const response = NextResponse.json(data);
    await tryPersistCommand(data, 'SYSTEM_UPDATE_BRANDING', data.payload);
    return response;
  }

  // ── Persona intent without a target mode → screen-aware clarification ──
  // BLOCKED for anonymous visitors (resolves to branding/persona mutation).
  if (!publicSurface && hasPersonaModeIntent(text)) {
    const onStudio = currentPath === '/client/dashboard/studio/branding';
    if (onStudio) {
      const data: ClientCommandResponse = {
        success: true,
        actionType: 'CLIENT_NOP',
        targetIds: [],
        payload: {},
        summary:
          "We're looking right at your Studio together! You can toggle between Sales or Concierge mode right here on your screen. Which one should we set?",
      };
      const response = NextResponse.json(data);
      await tryPersistCommand(data, 'CLIENT_NOP', {});
      return response;
    }
    const data: ClientCommandResponse = {
      success: true,
      actionType: 'SYSTEM_UPDATE_BRANDING',
      targetIds: [],
      payload: payloadOverrides,
      summary:
        "You got it—I've pulled up your Studio dashboard, where you can adjust both your visual Branding and AI Persona. Which mode are we setting today, sales or concierge?",
    };
    const response = NextResponse.json(data);
    await tryPersistCommand(data, 'SYSTEM_UPDATE_BRANDING', payloadOverrides);
    return response;
  }

  // ── Identity question → deterministic identity response ──────────────
  // "who are you" / "what is your name" resolve to a surface-appropriate
  // identity reply without any LLM round-trip. Anonymous visitors hear the
  // host business name; signed-in clients hear the assistant's own name.
  if (CLIENT_IDENTITY_INTENT_REGEX.test(text.trim())) {
    if (publicSurface) {
      const { data: tenantNameRow } = await supabaseAdmin
        .from('tenants')
        .select('name')
        .eq('id', tenantId)
        .maybeSingle();
      const businessName = tenantNameRow?.name?.trim() || 'our';
      const data: ClientCommandResponse = {
        success: true,
        actionType: 'CLIENT_NOP',
        targetIds: [],
        payload: {},
        summary: `I'm ${businessName}'s AI assistant. How can I help you today?`,
      };
      const response = NextResponse.json(data);
      await tryPersistCommand(data, 'CLIENT_NOP', {});
      return response;
    }
    const data: ClientCommandResponse = {
      success: true,
      actionType: 'CLIENT_NOP',
      targetIds: [],
      payload: {},
      summary: `I'm ${assistantName()}, your Client Portal assistant.`,
    };
    const response = NextResponse.json(data);
    await tryPersistCommand(data, 'CLIENT_NOP', {});
    return response;
  }

  // ── Disarm / stop / cancel intent → graceful acknowledgement ─────────
  // Matches cancellation phrases so they never fall through to the LLM as
  // unhandled conversational noise.
  if (CLIENT_DISARM_INTENT_REGEX.test(text.trim())) {
    if (publicSurface) {
      const { data: tenantNameRow } = await supabaseAdmin
        .from('tenants')
        .select('name')
        .eq('id', tenantId)
        .maybeSingle();
      const businessName = tenantNameRow?.name?.trim() || 'our';
      const data: ClientCommandResponse = {
        success: true,
        actionType: 'CLIENT_NOP',
        targetIds: [],
        payload: {},
        summary: `No problem at all! Feel free to come back anytime if you have more questions about ${businessName}.`,
      };
      const response = NextResponse.json(data);
      await tryPersistCommand(data, 'CLIENT_NOP', {});
      return response;
    }
    const data: ClientCommandResponse = {
      success: true,
      actionType: 'CLIENT_NOP',
      targetIds: [],
      payload: {},
      summary: "Of course — I'm here whenever you need me. Just say the word.",
    };
    const response = NextResponse.json(data);
    await tryPersistCommand(data, 'CLIENT_NOP', {});
    return response;
  }

  // ── Pending-offer confirmation → deterministic SYSTEM_NAVIGATE ──────────
  // Resolves a follow-up affirmative ("yes please") against the expiring
  // offer token issued by the appointment-count branch on the previous turn.
  // Runs BEFORE the navigation branches so a bare "yes" can never be swept up
  // by a verb regex. The href is rebuilt from the server-side allowlist —
  // the client-supplied token is symbolic only (offerId + server-issued
  // expiresAt), never a URL, so a forged token can at worst navigate to a
  // page the user could already request directly.
  //
  // Expired / unknown / anon tokens do NOT error: they fall through to the
  // normal pipeline so the user just gets a regular conversational reply.
  const pendingNavOffer = parsed.context?.pendingNav;
  if (
    !publicSurface &&
    pendingNavOffer &&
    CLIENT_AFFIRM_INTENT_REGEX.test(text.trim()) &&
    Date.now() < pendingNavOffer.expiresAt
  ) {
    const navTarget = PENDING_NAV_TARGETS[pendingNavOffer.offerId];
    if (navTarget) {
      const data: ClientCommandResponse = {
        success: true,
        actionType: 'SYSTEM_NAVIGATE',
        targetIds: [],
        payload: { ...payloadOverrides, tab: navTarget.tab, href: navTarget.href },
        summary: buildNavigationSummary(navTarget.href),
      };
      const response = NextResponse.json(data);
      await tryPersistCommand(data, 'SYSTEM_NAVIGATE', data.payload);
      return response;
    }
  }

  // ── Studio viewport navigation → deterministic SYSTEM_NAVIGATE ─────────
  // Runs BEFORE the booking, definition, and informational checks so that a
  // plain "open my FAQ" / "where is my CRM" navigates deterministically
  // instead of being captured as a booking or answered as a how-to guide. It
  // is skipped for explicit "teach me" phrasings (CLIENT_HOWTO_INTENT_REGEX),
  // which belong to the LLM's step-by-step guide.
  //
  // The persona-nav shortcut above runs first and keeps its own
  // SYSTEM_UPDATE_BRANDING + tab: 'persona' contract.
  //
  // This is the fix for the dropped-target bug: every viewport now resolves
  // here and carries BOTH `tab` and a real `href`, so the client hook never
  // has to guess and can never fall back to Branding for a Knowledge or
  // Integrations request.
  if (!publicSurface && hasNavigationIntent(text.trim()) && !CLIENT_HOWTO_INTENT_REGEX.test(text.trim())) {
    // A dashboard alias ("take me back to the dashboard", "show my home page")
    // resolves to a REAL route but carries NO Studio tab, so the old
    // `resolveClientStudioTab(...)`-only check bailed out here and let the
    // utterance fall through to the LLM. The model then answered with
    // SYSTEM_NAVIGATE and an empty payload, and `useZeederVoice` logged
    // `had no usable target (tab="undefined", href="undefined")` and refused
    // to navigate. Resolve through the dashboard-aware helper instead.
    //
    // The explicit alias check is load-bearing: `resolveNavigationTarget` is a
    // total function that FALLS BACK to the dashboard, so calling it
    // unconditionally would navigate to the dashboard for any stray navigation
    // verb ("show me the analytics"). Only an explicit Studio keyword or an
    // explicit dashboard alias may short-circuit.
    const hasStudioTab = resolveClientStudioTab(text.trim()) !== null;
    if (hasStudioTab || isDashboardAlias(text.trim())) {
      const { tab: navTab, href } = resolveNavigationTarget(text.trim());
      const data: ClientCommandResponse = {
        success: true,
        actionType: 'SYSTEM_NAVIGATE',
        targetIds: [],
        payload: { ...payloadOverrides, tab: navTab, href },
        summary: buildNavigationSummary(href),
      };
      const response = NextResponse.json(data);
      await tryPersistCommand(data, 'SYSTEM_NAVIGATE', data.payload);
      return response;
    }
  }

  // ── Appointment Requests dashboard navigation ───────────────────────────
  // Runs BEFORE the booking-intent check: "open my appointments" contains
  // the word "appointment", which would otherwise be captured by the booking
  // path and routed to the LLM as a booking capture. Deterministic here.
  //
  // The query-intent guard mirrors the CLIENT_HOWTO skip above: without it,
  // "show me how many appointments I have" matches the /\bshow\b/ nav verb
  // and NAVIGATES instead of counting. Count phrasings must win.
  if (
    !publicSurface &&
    hasNavigationIntent(text.trim()) &&
    hasAppointmentTarget(text.trim()) &&
    !hasBookingVerb(text.trim()) &&
    !CLIENT_APPOINTMENT_QUERY_INTENT_REGEX.test(text.trim())
  ) {
    const data: ClientCommandResponse = {
      success: true,
      actionType: 'SYSTEM_NAVIGATE',
      targetIds: [],
      payload: { ...payloadOverrides, tab: 'appointments', href: '/client/dashboard/appointments' },
      summary: buildNavigationSummary('/client/dashboard/appointments'),
    };
    const response = NextResponse.json(data);
    await tryPersistCommand(data, 'SYSTEM_NAVIGATE', data.payload);
    return response;
  }

  // ── Appointment count query ────────────────────────────────────────────
  // "do I have any new appointments?", "how many new leads do I have?".
  // Deterministic: queries the tenant_appointments table directly and folds
  // the grouped counts into a conversational summary. When there is something
  // to review, the response carries an expiring offer token (pendingNav) so a
  // follow-up "yes please" resolves to SYSTEM_NAVIGATE on the next turn.
  // Blocked for anonymous visitors (no session => no tenant-scoped read).
  if (!publicSurface && CLIENT_APPOINTMENT_QUERY_INTENT_REGEX.test(text.trim())) {
    const counts = await countAppointmentStatuses(tenantId);
    const data: ClientCommandResponse = {
      success: true,
      actionType: 'CLIENT_NOP',
      targetIds: [],
      payload: {
        counts,
        leadCount: counts.new,
        ...(counts.total > 0 ? { pendingNav: buildPendingNavOffer() } : {}),
      },
      summary: buildAppointmentCountSummary(counts),
    };
    const response = NextResponse.json(data);
    await tryPersistCommand(data, 'CLIENT_NOP', data.payload);
    return response;
  }

  // ── Booking intent → semantic fallback (structured field capture) ──
  // Routes to runSemanticFallback with bookingIntent=true. Booking is allowed
  // for both anon and authenticated callers (it's the core public use-case).
  // bookingIntent FORCES the SYSTEM_BOOKING_CAPTURE path regardless of the
  // model's self-labeled actionType, so capture is deterministic (the model
  // does not reliably emit the exact actionType string on its own).
  if (CLIENT_BOOKING_INTENT_REGEX.test(text.trim())) {
    return runSemanticFallback(text, currentPath, previewDraft, {
      supabase,
      tenantId,
      userId,
      testMode,
      publicSurface,
      testTurn,
      bookingIntent: true,
      clientMemories: parsed.context?.clientMemories,
    });
  }

  // ── Definition / terminology queries → deterministic knowledge base lookup ──
  // Queries like "what is this portal", "explain signals", "what are integrations"
  // are definitional/FAQ-style and can be answered from a cached knowledge base
  // without an LLM round-trip. Returns immediately if matched, otherwise falls
  // through to the semantic fallback.
  if (CLIENT_DEFINITION_INTENT_REGEX.test(text.trim())) {
    const matched = lookupDefinition(text);
    if (matched) {
      const data: ClientCommandResponse = {
        success: true,
        actionType: 'SYSTEM_EXPLAIN',
        targetIds: [],
        payload: { term: matched.title },
        summary: buildDefinitionResponse(matched),
      };
      const response = NextResponse.json(data);
      await tryPersistCommand(data, 'SYSTEM_EXPLAIN', data.payload);
      return response;
    }
    // No definition matched; fall through to semantic fallback for LLM answer
    return runSemanticFallback(text, currentPath, previewDraft, {
      supabase,
      tenantId,
      userId,
      testMode,
      publicSurface,
      testTurn,
      bookingIntent: false,
      definitionQuery: true,
      clientMemories: parsed.context?.clientMemories,
    });
  }

  // ── Informational / how-to queries → LLM (never the canned HELP block) ──
  // Questions like "how do I upload my logo" or "Tell me about your products"
  // are educational/topic-specific, not capability listings. Route them to the
  // semantic fallback (runSemanticFallback) so the agent returns a page-aware,
  // step-by-step UI guide or KB-informed response instead of the static
  // SYSTEM_HELP response. This must run BEFORE the help check so topic-specific
  // queries are never hijacked by the help regex.
  if (CLIENT_INFORMATIONAL_INTENT_REGEX.test(text.trim())) {
    return runSemanticFallback(text, currentPath, previewDraft, {
      supabase,
      tenantId,
      userId,
      testMode,
      publicSurface,
      testTurn,
      bookingIntent: false,
      clientMemories: parsed.context?.clientMemories,
    });
  }

  // ── Pre-LLM help short-circuit (isolated client capabilities) ───────
  // Pure capability/help questions that resolve to a canned `SYSTEM_HELP` block.
  // Runs AFTER definition and informational checks so specific product/service
  // queries ("Tell me about your products") don't get hijacked by help regex.
  if (CLIENT_HELP_INTENT_REGEX.test(text.trim())) {
    // Anonymous visitors get a personalized, visitor-facing line hydrated with
    // the host business name. We do NOT surface the Studio capability list /
    // brandingCapabilities — those are internal platform detail not meant for
    // a public embed. Authenticated clients keep the full capability listing.
    if (publicSurface) {
      const { data: tenantNameRow } = await supabaseAdmin
        .from('tenants')
        .select('name')
        .eq('id', tenantId)
        .maybeSingle();
      const businessName = tenantNameRow?.name?.trim() || 'our';
      return NextResponse.json({
        success: true,
        actionType: 'SYSTEM_HELP',
        targetIds: [],
        payload: {},
        summary: `I'm ${businessName}'s AI assistant. I can help you book appointments or answer questions about our services. What would you like to know?`,
      });
    }
    const availableCommands = buildClientCapabilities();
    const data: ClientCommandResponse = {
      success: true,
      actionType: 'SYSTEM_HELP',
      targetIds: [],
      payload: {
        availableCommands,
        brandingCapabilities: {},
      },
      summary:
        'Here are the things you can ask me to do in your client portal. ' +
        'Try saying: "' + (HELP_VOICE_EXAMPLES[0] ?? availableCommands[0] ?? 'List capabilities') + '".',
    };
    const response = NextResponse.json(data);
    await tryPersistCommand(data, 'SYSTEM_HELP', {});
    return response;
  }

  // ── Tier 1 miss → Tier 2 Semantic Fallback (Conversational Border) ──
  // The deterministic regex pass resolved nothing, so we hand the utterance to
  // a client-scoped LLM completion that performs the "Pivot & Pull" and keeps
  // the user corralled within the client surface. If the LLM is unavailable or
  // errors, it degrades to the same graceful CLIENT_NOP.
  if (!resolvedActionId) {
    return runSemanticFallback(text, currentPath, previewDraft, {
      supabase,
      tenantId,
      userId,
      testMode,
      publicSurface,
      testTurn,
      bookingIntent: false,
      clientMemories: parsed.context?.clientMemories,
    });
  }

  const systemType = ACTION_ID_TO_SYSTEM_TYPE[resolvedActionId];
  if (!systemType) {
    const data: ClientCommandResponse = {
      success: true,
      actionType: 'CLIENT_NOP',
      targetIds: [],
      payload: {},
      summary: 'That command isn\'t available on the client surface.',
    };
    const response = NextResponse.json(data);
    await tryPersistCommand(data, 'CLIENT_NOP', {});
    return response;
  }

  // BLOCK for anonymous visitors: the only Tier-1 system actions are branding
  // mutations and telemetry reads — neither may be triggered by a public embed.
  // Personalize the degradation response with the host business name.
  if (publicSurface && (systemType === 'SYSTEM_UPDATE_BRANDING' || systemType === 'SYSTEM_UPDATE_PERSONA' || systemType === 'SYSTEM_MANAGE_MEMORY' || systemType === 'SYSTEM_PUBLISH_DRAFT' || systemType === 'SYSTEM_TELEMETRY')) {
    const { data: tenantNameRow } = await supabaseAdmin
      .from('tenants')
      .select('name')
      .eq('id', tenantId)
      .maybeSingle();
    const businessName = tenantNameRow?.name?.trim() || 'us';
    return NextResponse.json({
      success: true,
      actionType: 'CLIENT_NOP',
      targetIds: [],
      payload: {},
      summary: `I'm ${businessName}'s AI assistant. I can help you book, reschedule, or answer questions about our services.`,
    });
  }

  // Confirm the action still exists in the registry.
  const entry = zeederActionRegistry.get(resolvedActionId);
  if (!entry) {
    return NextResponse.json(
      {
        success: false,
        actionType: 'CLIENT_NOP',
        targetIds: [],
        payload: {},
        summary: `Action "${resolvedActionId}" is not registered.`,
        error: `Registry missing entry for "${resolvedActionId}".`,
      },
      { status: 500 },
    );
  }

  // ── Tier 1 persona-mode injection ──────────────────────────────────
  // If this resolved to `updateBranding` via a persona-mode directive, merge
  // `aiPersona.personaMode` into the payload (preserving any existing
  // aiPersona subkeys) so `useZeederVoice` can route it to `UPDATE_PERSONA`.
  let responsePayload = payloadOverrides;
  if (resolvedActionId === 'updateBranding') {
    const detectedPersonaMode = extractPersonaMode(text);
    if (detectedPersonaMode) {
      responsePayload = {
        ...payloadOverrides,
        aiPersona: {
          ...(payloadOverrides.aiPersona as Record<string, unknown> | undefined),
          personaMode: detectedPersonaMode,
        },
      };
    }
  }

  if (resolvedActionId === 'navigate') {
    // Belt-and-braces target resolution. The early deterministic branch above
    // already handles explicit viewport navigation, but `navigate` can also be
    // reached with a client-supplied `actionId` or an alias the resolver does
    // not recognise. Resolve the destination here too so the payload ALWAYS
    // carries a real `href` — an empty payload is what made the client hook
    // fall back to Branding.
    const navTarget = resolveNavigationTarget(text.trim());
    responsePayload = {
      ...payloadOverrides,
      ...(navTarget.tab ? { tab: navTarget.tab } : {}),
      href: navTarget.href,
    };
  }

  const data: ClientCommandResponse = {
    success: true,
    actionType: systemType,
    targetIds: [],
    payload: responsePayload,
    // Conversational, TTS-ready confirmation. Never echoes the raw SYSTEM_*
    // identifier or a route path — see `buildActionSummary`.
    summary: buildActionSummary(systemType, { href: responsePayload.href as string | undefined }),
  };
  const response = NextResponse.json(data);
  await tryPersistCommand(data, systemType, responsePayload);
  return response;
}

// ──────────────────────────── Semantic Fallback ──────────────────────────

/**
 * Tier 2 conversational fallback, invoked only when Tier 1 deterministic
 * parsing fails to resolve an intent.
 *
 * Calls a fast, client-scoped Groq completion with the "Pivot & Pull" system
 * prompt and returns its conversational reply. The LLM's `actionType` is
 * whitelisted to the two client-safe dispatchable intents; anything else is
 * collapsed to `CLIENT_NOP` so the view never shifts off-surface. Malformed
 * JSON, a missing API key, or any transport error degrades gracefully to the
 * same deterministic CLIENT_NOP response the Tier 1 pass would have produced.
 */
interface PersistContext {
  clientMemories?: Record<string, string>;
  supabase: SupabaseClient;
  tenantId: string | null;
  userId: string | null;
  testMode: boolean;
  publicSurface: boolean;
  /** Studio test chat: the turn this reply is counted in. */
  testTurn?: TestTurnMeter | null;
  bookingIntent?: boolean;
  definitionQuery?: boolean;
}

async function runSemanticFallback(
  text: string,
  _currentPath: string = '',
  previewDraft: PreviewDraft = {},
  persistCtx?: PersistContext,
): Promise<NextResponse<ClientCommandResponse>> {
  const publicSurface = persistCtx?.publicSurface ?? false;
  // A test (the Studio's test chat, or a console test drive) reads memories
  // and leads but writes none: no lead row, no visitor or client memory.
  const learns = !(persistCtx?.testMode ?? false);
  const testTurn = persistCtx?.testTurn ?? null;
  const bookingIntent = persistCtx?.bookingIntent ?? false;
  const _definitionQuery = persistCtx?.definitionQuery ?? false;
  const availableCommands = buildClientCapabilities();
  const capabilityPayload: Record<string, unknown> = { availableCommands, brandingCapabilities: {} };

  // ── Relational memory ──────────────────────────────────────────────────
  // Authenticated users: keyed by userId from client_memories.
  // Anonymous visitors: keyed by self-reported contact detail from
  // tenant_appointments + visitor_memories. Lookup is silent — the AI gets
  // context without announcing "I remember you."
  const memories: ClientMemoryMap = {};
  let anonIdentityType: VisitorIdentityType | null = null;
  let anonIdentityValue: string | null = null;

  if (!publicSurface) {
    const mem = await getClientMemories(persistCtx?.tenantId ?? null, persistCtx?.userId ?? null);
    Object.assign(memories, mem);
  } else if (persistCtx?.tenantId) {
    const booking = buildBookingCapture({}, text, null);
    if (booking.hasContact) {
      const phone = normalizeVisitorPhone(booking.phone);
      const email = normalizeVisitorEmail(null);

      if (phone) {
        anonIdentityType = 'phone';
        anonIdentityValue = phone;

        const { data: appointment } = await supabaseAdmin
          .from('tenant_appointments')
          .select('client_name')
          .eq('tenant_id', persistCtx.tenantId)
          .eq('client_phone', phone)
          .eq('status', 'LEAD')
          .maybeSingle();

        if (appointment?.client_name) {
          memories.client_name = appointment.client_name;
        }

        const visitorMems = await getVisitorMemories(persistCtx.tenantId, 'phone', phone);
        Object.assign(memories, visitorMems);
      } else if (email) {
        anonIdentityType = 'email';
        anonIdentityValue = email;

        const visitorMems = await getVisitorMemories(persistCtx.tenantId, 'email', email);
        Object.assign(memories, visitorMems);
      }

      if (booking.firstName && !memories.client_name) {
        memories.client_name = booking.firstName;
      }
    }
  }

  if (persistCtx?.clientMemories && typeof persistCtx.clientMemories === "object") {
    Object.assign(memories, persistCtx?.clientMemories);
  }

  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    const data: ClientCommandResponse = {
      success: true,
      actionType: 'CLIENT_NOP',
      targetIds: [],
      payload: capabilityPayload,
      summary: "I didn't catch a command I can run in your client portal.",
    };
    if (persistCtx) {
      await tryPersistCommandInCtx(persistCtx, text, data, 'CLIENT_NOP', {});
    }
    if (testTurn) testTurn.served = false;
    if (learns && !publicSurface) {
      void extractAndStoreMemories(persistCtx?.tenantId ?? null, persistCtx?.userId ?? null, text);
    } else if (learns && anonIdentityType && anonIdentityValue) {
      void extractAndStoreVisitorMemories(persistCtx?.tenantId ?? null, anonIdentityType, anonIdentityValue, text);
    }
    return NextResponse.json(data);
  }

  try {
    const groq = new Groq({ apiKey });

    // Anonymous callers cannot read `tenants` via RLS, so hydrate with the
    // admin client; authenticated callers use their own session client.
    const tenantClient = publicSurface ? supabaseAdmin : (persistCtx?.supabase ?? null);

    // The tenant's identity (name, persona, brand, operator prompt) drives the
    // reply. When a tenant is resolved but its profile cannot be read, report
    // it rather than answer as a nameless "your business". Only a caller with
    // no tenant at all gets the builder's generic defaults.
    let tenantDetails: TenantPromptProfile | null = null;
    if (tenantClient && persistCtx?.tenantId) {
      const profileResult = await loadTenantPromptProfile(tenantClient, persistCtx.tenantId);
      if (!profileResult.ok) {
        console.error(
          '[process-command] tenant prompt profile unavailable:',
          describeTenantPromptProfileFailure(profileResult),
        );
        return NextResponse.json(
          failure('The assistant is unavailable right now. Please try again shortly.', 'Tenant profile unavailable'),
          { status: 503 },
        );
      }
      tenantDetails = profileResult.profile;
    }

    // ── KB-RAG-TRACE: incoming tenant identity ──────────────────────────
    // Gated: `text` is the client's VERBATIM free-text command (may contain a
    // name, email or phone number) and tenantId identifies the account.
    if (process.env.NODE_ENV !== 'production') {
      console.log('[KB-RAG-TRACE] incoming tenantId:', persistCtx?.tenantId ?? null, 'publicSurface:', publicSurface, 'query:', text);
    }

        // ── Knowledge Base context fetch ─────────────────────────────────────
    // Pull active tenant_knowledge entries via the dedicated retrieval engine
    // (getTenantKnowledgeContext) so the public widget can reference custom
    // products/services instead of only the hardcoded template catalog.
    // The engine enforces multi-tenant isolation (tenant_id + is_active = true)
    // and never throws — failures resolve to an empty result with error.
    let knowledgeEntries: KnowledgeEntry[] = [];
    if (persistCtx?.tenantId && tenantClient) {
      const { items: kbItems, error: kbError } = await getTenantKnowledgeContext(
        persistCtx.tenantId,
        tenantClient,
      );

      if (kbError) {
        // Operational signal, kept in production: an unexpected failure is
        // exactly what a log aggregator should capture. The Supabase error
        // object carries no tenant content, so this is safe to emit.
        console.warn('[KB-RAG-TRACE] Knowledge retrieval error (non-blocking):', kbError);
      } else if (process.env.NODE_ENV !== 'production') {
        // Gated: `kbItems` is raw tenant knowledge-base CONTENT (products,
        // pricing, service descriptions) — proprietary customer data.
        console.log('[KB-RAG-TRACE] KB query tenant_id:', persistCtx.tenantId, 'results:', kbItems);
      }

      // Deduplicate by title & content snippet to prevent product repetition.
      const seen = new Set<string>();
      knowledgeEntries = kbItems
        .map((item: KnowledgeItem): KnowledgeEntry => ({
          title: item.title,
          content: item.content,
          category: item.category ?? null,
        }))
        .filter((entry) => {
          const key = `${entry.title.trim().toLowerCase()}:${entry.content.trim().slice(0, 50).toLowerCase()}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });

      if (knowledgeEntries.length > 0 && process.env.NODE_ENV !== 'production') {
        // Gated: titles are customer-authored KB entry names.
        console.log('[KB-RAG-TRACE] KB entries after dedup:', knowledgeEntries.map(e => ({ title: e.title, contentLen: e.content.length, category: e.category })));
      }
    }

    // Studio preview drafts (unsaved brand name, persona, vibe) override the
    // saved tenant identity for this one reply. Every caller is signed in and
    // allowed to reach the tenant, and the draft changes only the reply it
    // receives; nothing is saved.
    const draft: PreviewDraft = previewDraft;
    const promptTenant: TenantPromptProfile | null = tenantDetails
      ? {
          ...tenantDetails,
          ...(draft.brandName ? { name: draft.brandName } : {}),
          ...(draft.persona ? { preferred_voice: draft.persona } : {}),
        }
      : null;

    const hydratedSystemPrompt = buildSystemPrompt(
      promptTenant,
      {
        vibe: draft.vibe,
        persona: draft.persona,
        businessName: draft.brandName,
      },
      memories,
      publicSurface ? 'public' : 'client',
      knowledgeEntries,
    );

    // ── Log system prompt for debugging ─────────────────────────────────
    // Gated: `hydratedSystemPrompt` embeds tenant branding, persona, memories
    // and the full KB catalog. Only lengths/booleans are emitted in production,
    // and only where they are genuinely operational.
    if (process.env.NODE_ENV !== 'production') {
      console.log('[KB-RAG-TRACE] System prompt length:', hydratedSystemPrompt.length, 'KB entries:', knowledgeEntries.length);

      // Check if KB section is actually in the prompt
      const kbSectionFound = hydratedSystemPrompt.includes('=== CUSTOM PRODUCT & SERVICE CATALOG ===');
      console.log('[KB-RAG-TRACE] KB section in prompt?', kbSectionFound);
      if (kbSectionFound) {
        const kbStart = hydratedSystemPrompt.indexOf('=== CUSTOM PRODUCT & SERVICE CATALOG ===');
        const kbEnd = hydratedSystemPrompt.indexOf('===', kbStart + 50);
        const kbSection = hydratedSystemPrompt.substring(kbStart, kbEnd > 0 ? Math.min(kbEnd, kbStart + 600) : kbStart + 600);
        console.log('[KB-RAG-TRACE] KB section content:', kbSection);
      }
    }

    // ── Dynamic integration tool injection ──────────────────────────
    // Read the client's saved `widget_config.integrations` and expose only the
    // tools whose integration is active & configured. This makes the model
    // aware of the tenant's real capability set without any client-supplied
    // flag. The resolved tools are rendered into the system prompt below.
    // SKIPPED for anon: a public embed must never be able to trigger a tenant
    // integration connector.
    const widgets =
      (tenantDetails?.widget_config as Record<string, unknown> | null | undefined) ?? null;
    const integrations =
      widgets && typeof widgets === 'object'
        ? (widgets.integrations as Record<string, Record<string, unknown>> | undefined)
        : undefined;
    const activeTools = publicSurface ? [] : resolveActiveTools(integrations);
    const toolsPrompt = publicSurface ? '' : buildIntegrationToolsPrompt(activeTools);
    const JSON_RESPONSE_DIRECTIVE = [
      '',
      '=== RESPONSE FORMAT (STRICT) ===',
      'You MUST respond with a SINGLE valid JSON object and nothing else — no markdown, no code fences, no prose outside the JSON.',
      'The response MUST be valid JSON format. Output ONLY the JSON object; never wrap it in a code block and never add commentary before or after it.',
      'For bookings, put the phone number in the payload as DIGITS ONLY (e.g. "0821234567"), never as prose.',
      `Allowed "actionType" values: ${[...allowedActions(publicSurface)].join(' | ')} (use "CLIENT_NOP" for normal conversational replies).`,
      '  - "summary": the plain-text reply shown and read aloud to the user. Follow the ASSISTANT PERSONA & CONVERSATIONAL VOICE GUIDELINES: contractions, a warm human opener, ONE punchy sentence for actions, and absolutely no trailing dots or ellipses (never "branding page........."). Never echo action identifiers or route paths.',
      '  - "payload": for bookings, include { "firstName": string|null, "phone": string|null, "treatment": string|null, "preferredDate": string|null, "preferredTime": string|null, "notes": string|null }.',
      'Example: { "actionType": "CLIENT_NOP", "summary": "Hey! What can I help you configure today?" }',
    ].join('\n');

    const enrichedSystemPrompt = toolsPrompt
      ? `${hydratedSystemPrompt}\n${toolsPrompt}${JSON_RESPONSE_DIRECTIVE}`
      : `${hydratedSystemPrompt}${JSON_RESPONSE_DIRECTIVE}`;

const completion = await groq.chat.completions.create({
      model: CLIENT_COMMAND_MODEL,
      temperature: 0.7,
      max_tokens: 800,
      response_format: { type: 'json_object' },
      messages: [
          { role: 'system', content: enrichedSystemPrompt },
          { role: 'user', content: text },
        ],
    });

    if (testTurn) await logTestTurnCost(testTurn, completion);

    const content = completion.choices[0]?.message?.content;
    // ── Trace logging: NON-PRODUCTION ONLY ─────────────────────────────────
    // These three traces echo the raw LLM response AND the user's verbatim
    // command into the log stream. The user command is free-text PII (a client
    // may say "email me at jane@acme.com"), and the model response can echo it
    // back. Gated so production aggregators never receive either.
    if (process.env.NODE_ENV !== 'production') {
      console.log('[KB-RAG-TRACE] Groq call completed. Response status:', completion.usage?.prompt_tokens, 'output tokens:', completion.usage?.completion_tokens);
      console.log('[KB-RAG-TRACE] LLM raw response:', content?.substring(0, 300));
      console.log('[KB-RAG-TRACE] Query was:', text, '| KB entries available:', knowledgeEntries.map(e => e.title).join(', '));
    }
    let llmParsed: { actionType?: string; summary?: string; payload?: unknown } = {};
    if (content) {
      // Strip stray markdown code-fence wrappers (```json … ```) and a leading
      // BOM that the model sometimes emits despite the json_object directive,
      // so JSON.parse sees clean JSON. This mirrors the sanitizer used by the
      // apply-vibe path and prevents an otherwise-valid reply from failing.
      const cleaned = content
        .replace(/^\uFEFF/, '')
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/```\s*$/i, '')
        .trim();
      try {
        const maybe = JSON.parse(cleaned);
        if (maybe && typeof maybe === 'object' && !Array.isArray(maybe)) {
          llmParsed = maybe as { actionType?: string; summary?: string; payload?: unknown };
        } else if (process.env.NODE_ENV !== 'production') {
          // Valid JSON, but not a plain object (null / array / scalar). This
          // degrades to CLIENT_NOP silently — the same failure class as a
          // schema mismatch on the reseller route, so it is logged the same way.
          console.error(
            '[ClientProcessCommand] LLM JSON was not a plain object (type:',
            Array.isArray(maybe) ? 'array' : typeof maybe,
            ') — degrading to CLIENT_NOP. Raw:',
            JSON.stringify(maybe),
          );
        }
      } catch (parseErr) {
        if (process.env.NODE_ENV !== 'production') {
          console.error(
            '[ClientProcessCommand] LLM response failed JSON.parse (degrading to CLIENT_NOP):',
            parseErr instanceof Error ? parseErr.message : String(parseErr),
          );
          console.error(
            '[ClientProcessCommand] Unparseable raw content (first 500 chars):',
            content.slice(0, 500),
          );
        }
        llmParsed = {};
      }
    }

    const rawAction = (llmParsed.actionType ?? 'CLIENT_NOP').toString().toUpperCase();
    // When the request was routed as a booking intent, FORCE the booking action
    // type so capture is deterministic — the model may not emit the exact
    // SYSTEM_BOOKING_CAPTURE label, but we still extract its structured payload.
    const actionType = bookingIntent
      ? 'SYSTEM_BOOKING_CAPTURE'
      : allowedActions(publicSurface).has(rawAction)
        ? rawAction
        : 'CLIENT_NOP';

    if (process.env.NODE_ENV !== 'production') {
      console.log('[KB-RAG-TRACE] LLM parsed actionType:', llmParsed.actionType, '| Final actionType:', actionType, '| Summary:', llmParsed.summary?.substring(0, 100));
    }

    // A model actionType outside the allowlist silently degrades to CLIENT_NOP.
    // That is the client-surface equivalent of a schema mismatch on the reseller
    // route, so it gets the same gated diagnostic — otherwise a drifting model
    // (or a prompt/allowlist mismatch) is invisible in production.
    if (process.env.NODE_ENV !== 'production' && actionType === 'CLIENT_NOP' && rawAction !== 'CLIENT_NOP') {
      console.error(
        '[ClientProcessCommand] Model actionType not in allowlist — degraded to CLIENT_NOP. Parsed actionType:',
        llmParsed.actionType,
        '| allowed:',
        JSON.stringify(Array.from(allowedActions(publicSurface))),
      );
    }

    const detectedPersonaMode = extractPersonaMode(text);
    let responsePayload = capabilityPayload;
    if (actionType === 'SYSTEM_UPDATE_BRANDING' && detectedPersonaMode) {
      responsePayload = {
        ...capabilityPayload,
        aiPersona: {
          ...(capabilityPayload.aiPersona as Record<string, unknown> | undefined),
          personaMode: detectedPersonaMode,
        },
      };
    }

    // ── Booking capture (allowed for anon + authed) ─────────────────
    // Sanitize the LLM-extracted payload (untrusted model output) and persist a
    // lead row to tenant_appointments when a contact detail is present.
    if (actionType === 'SYSTEM_BOOKING_CAPTURE') {
      const booking = buildBookingCapture(llmParsed.payload ?? {}, text, llmParsed.summary ?? null);
      if (booking && booking.hasContact && persistCtx?.tenantId) {
        try {
          // Dedup: update the existing active LEAD for this tenant + phone
          // (upgrading a fallback name to the newly provided real name)
          // instead of inserting a duplicate dashboard row.
          if (booking.phone && learns) {
            await upsertAppointmentLead({
              tenantId: persistCtx.tenantId,
              clientName: booking.firstName,
              clientPhone: booking.phone,
              initialIntent: booking.notes ?? booking.treatment,
            });
          }
          // Name-only (no phone): intentionally no LEAD row. A phone-less row
          // can never match the (tenant_id, client_phone) dedup key, so every
          // repeat message would insert another duplicate. The dashboard
          // groups leads by phone — a name-only row is noise. The visitor's
          // name is still retained via visitor_memories / response payload.
        } catch (err) {
          // Non-blocking for the command response, but a silent swallow here
          // would leave the widget's "BOOKING SECURED" banner floating with no
          // row behind it. Log loudly so the failure is visible in production.
          console.error('[API_CLIENT_PROCESS_COMMAND_BOOKING_CAPTURE_ERROR]:', err);
        }
        responsePayload = {
          firstName: booking.firstName,
          phone: booking.phone,
          treatment: booking.treatment,
          preferredDate: booking.preferredDate,
          preferredTime: booking.preferredTime,
          notes: booking.notes,
        };
      } else {
        // No usable contact -> treat as a normal conversational reply.
        return NextResponse.json({
          success: true,
          actionType: 'CLIENT_NOP',
          targetIds: [],
          payload: {},
          summary:
            'Happy to help you book! Could you share your name and a phone number so we can confirm?',
        });
      }
    }

    // ── Integration tool execution ──────────────────────────────────
    // BLOCKED for anon (see activeTools=[] above). For authed callers, execute
    // only allowed tenant tools and fold the confirmation into the summary.
    const functionCall = parseFunctionCall(llmParsed as Record<string, unknown>);
    let toolResultMessage: string | null = null;
    if (functionCall && !publicSurface && INTEGRATION_TOOL_BY_NAME[functionCall.name]) {
      const isAllowed = activeTools.some((t) => t.name === functionCall.name);
      if (isAllowed) {
        const result = await executeIntegrationTool(functionCall, {
          tenantId: persistCtx?.tenantId ?? null,
          integrations,
        });
        toolResultMessage = result.message;
        responsePayload = {
          ...responsePayload,
          toolCall: { name: functionCall.name, ok: result.ok, detail: result.detail ?? {} },
        };
      }
    }

    // Forward LLM payload for structured client voice actions so executors
    // receive the extracted fields (assistantName, content, confirm, etc.).
    if (
      actionType === 'SYSTEM_UPDATE_PERSONA' ||
      actionType === 'SYSTEM_MANAGE_MEMORY' ||
      actionType === 'SYSTEM_PUBLISH_DRAFT'
    ) {
      responsePayload = { ...(llmParsed.payload as Record<string, unknown> ?? {}) };
    }

    // ── Summary normalization ────────────────────────────────────────
    // Model output is untrusted: strip trailing ellipses/dots, swap mechanical
    // openers ("Sure no problem opening...") for the ZEEDER voice, and guarantee
    // a punchy single-sentence TTS cadence before it reaches the client.
    const GENERIC_SUMMARY_FALLBACK =
      "I didn't quite catch that. What can I help you configure in your portal today?";
    const summary = humanizeSummary(toolResultMessage ?? llmParsed.summary, GENERIC_SUMMARY_FALLBACK);

    const data: ClientCommandResponse = {
      success: true,
      actionType,
      targetIds: [],
      payload: responsePayload,
      summary,
    };
    if (persistCtx) {
      await tryPersistCommandInCtx(persistCtx, text, data, actionType, responsePayload);
    }
    // Fire-and-forget: learn new facts from this turn without blocking the
    // response. Memory extraction failures are non-fatal.
    if (learns && !publicSurface) {
      void extractAndStoreMemories(persistCtx?.tenantId ?? null, persistCtx?.userId ?? null, text);
    } else if (learns && anonIdentityType && anonIdentityValue) {
      void extractAndStoreVisitorMemories(persistCtx?.tenantId ?? null, anonIdentityType, anonIdentityValue, text);
      void touchVisitorMemory(persistCtx?.tenantId ?? null, anonIdentityType, anonIdentityValue);
    }
    return NextResponse.json(data);
  } catch (err) {
    // `text` is the client's VERBATIM free-text utterance (may contain a name,
    // email or phone number), so it is dev-only. The error, stack and
    // hasApiKey flag are genuine operational signals and stay in production.
    if (process.env.NODE_ENV !== 'production') {
      console.error('[process-command] Semantic fallback catch triggered:', {
        error: err instanceof Error ? err.message : JSON.stringify(err),
        stack: err instanceof Error ? err.stack : undefined,
        hasApiKey: Boolean(process.env.GROQ_API_KEY),
        text,
      });
    }
    // ── BOOK-as-LEAD defense-in-depth recovery ──────────────────────
    // A Groq `json_validate_failed` (or any throw) lands here BEFORE the
    // booking payload is assembled. If the raw utterance still carries a
    // booking intent AND a phone number, recover the lead deterministically
    // from free text and return a valid SYSTEM_BOOKING_CAPTURE instead of a
    // dead-end CLIENT_NOP — otherwise the phone number is silently dropped.
    if (
      (bookingIntent || BOOKING_FALLBACK_INTENT_RE.test(text)) &&
      PHONE_FALLBACK_RE.test(text)
    ) {
      const booking = buildBookingCapture({}, text, null);
      if (booking.phone && persistCtx?.tenantId) {
        try {
          // Dedup by tenant + phone, upgrading a fallback name if a real one
          // is now available — same contract as the in-try booking path.
          if (learns) await upsertAppointmentLead({
            tenantId: persistCtx.tenantId,
            clientName: booking.firstName,
            clientPhone: booking.phone,
            initialIntent: booking.notes ?? booking.treatment,
          });
        } catch (leadErr) {
          // Non-blocking for the command response, but a silent swallow would
          // leave the widget's "BOOKING SECURED" banner with no row behind it.
          console.error('[API_CLIENT_PROCESS_COMMAND_BOOKING_FALLBACK_ERROR]:', leadErr);
        }
        const bookingData: ClientCommandResponse = {
          success: true,
          actionType: 'SYSTEM_BOOKING_CAPTURE',
          targetIds: [],
          payload: {
            firstName: booking.firstName,
            phone: booking.phone,
            treatment: booking.treatment,
            preferredDate: booking.preferredDate,
            preferredTime: booking.preferredTime,
            notes: booking.notes,
          },
          summary: humanizeSummary(
            booking.firstName
              ? `Perfect ${booking.firstName} — you're booked in! We've got your number and we'll confirm shortly.`
              : "Perfect — you're booked in! We've got your number and we'll confirm shortly.",
            "Perfect — you're booked in! We'll confirm shortly.",
          ),
        };
        if (persistCtx) {
          await tryPersistCommandInCtx(
            persistCtx,
            text,
            bookingData,
            'SYSTEM_BOOKING_CAPTURE',
            bookingData.payload as Record<string, unknown>,
          );
        }
        // Learn the visitor identity for anon callers, mirroring the success path.
        if (learns && publicSurface && booking.phone) {
          const normalizedPhone = normalizeVisitorPhone(booking.phone);
          if (normalizedPhone) {
            void extractAndStoreVisitorMemories(persistCtx?.tenantId ?? null, 'phone', normalizedPhone, text);
            void touchVisitorMemory(persistCtx?.tenantId ?? null, 'phone', normalizedPhone);
          }
        }
        return NextResponse.json(bookingData);
      }
    }

    // Resilient fallback: if the LLM is unreachable we still answer
    // informational add-on questions from the static catalog so the user
    // never hears a generic snag for "What is smart booking?".
    const localAnswer = buildLocalAddonAnswer(text);
    const fallbackSummary = publicSurface
      ? "I'm here to help — you can book, reschedule, or ask me about our services."
      : "I'm here to help, though I hit a slight snag processing that. Would you like to update your branding or check your telemetry signals?";
    const summary = localAnswer ?? fallbackSummary;
    if (testTurn) testTurn.served = false;
    const data: ClientCommandResponse = {
      success: true,
      actionType: 'CLIENT_NOP',
      targetIds: [],
      payload: capabilityPayload,
      summary: humanizeSummary(summary, fallbackSummary),
    };
    if (persistCtx) {
      await tryPersistCommandInCtx(persistCtx, text, data, 'CLIENT_NOP', {});
    }
    return NextResponse.json(data);
  }
}

async function tryPersistCommandInCtx(
  ctx: PersistContext,
  text: string,
  response: ClientCommandResponse,
  actionType: string,
  payload: Record<string, unknown>,
): Promise<void> {
  // Anonymous callers persist nothing (no session/userId, no tenant mutation).
  if (ctx.testMode || ctx.publicSurface) return;
  try {
    await persistChatMessage(ctx.supabase, ctx.tenantId, ctx.userId!, text, {
      actionType: response.actionType,
      summary: response.summary,
    });
    if (!['CLIENT_NOP', 'SYSTEM_HELP'].includes(actionType)) {
      await logPlatformAction({
        supabase: ctx.supabase,
        tenantId: ctx.tenantId,
        userId: ctx.userId!,
        actionId: actionType,
        params: payload,
        result: response.payload,
        surface: 'client',
      });
    }
  } catch (err) {
    console.error('[process-command] Persistence error:', err);
  }
}

// ──────────────────────────── Unsupported Methods ───────────────────────

export async function GET(): Promise<NextResponse> {
  return NextResponse.json({ error: 'Method not allowed' }, { status: 405 });
}

export async function PUT(): Promise<NextResponse> {
  return NextResponse.json({ error: 'Method not allowed' }, { status: 405 });
}

export async function DELETE(): Promise<NextResponse> {
  return NextResponse.json({ error: 'Method not allowed' }, { status: 405 });
}
