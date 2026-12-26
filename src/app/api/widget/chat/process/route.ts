/**
 * @file route.ts
 *
 * Public Widget Chat Process Endpoint
 *
 * This endpoint handles anonymous visitor messages from the public chat widget
 * embedded on third-party websites. It differs critically from /api/client/process-command:
 *
 * 1. NO authentication required (widget is public)
 * 2. Uses `surface: 'public'` to enforce behavioral boundaries
 * 3. Returns tenant-specific branding, not platform identity
 * 4. Rate-limited by IP to prevent abuse
 * 5. All responses are scoped to the tenant and cannot escalate to client/admin actions
 *
 * Usage caps (phase 4 of widget self-serve):
 * - The server issues the conversation thread id on a visitor's first turn
 *   (public.widget_begin_turn) and counts turns itself; the browser's history
 *   and turn count are never trusted.
 * - A billable conversation is up to widget_turns_per_conversation visitor
 *   turns. When the account has none left, a new conversation is refused
 *   before the model is called and the widget shows its lead form instead
 *   ({ mode: 'lead_form' }). A conversation already under way can finish.
 * - Usage is recorded (public.record_usage) only after a reply was produced,
 *   and the cost of serving the turn goes to usage_cost_log.
 * - What the model receives is bounded by platform_settings: the model and
 *   reasoning effort, the last widget_history_messages messages, and the
 *   knowledge entries that fit widget_kb_char_budget. The system prompt is the
 *   same bytes on every turn so Groq serves it from its prompt cache.
 */

import { NextRequest, NextResponse } from 'next/server';
import Groq from 'groq-sdk';
import { z } from 'zod';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { getTenantBySlug } from '@/core/tenant/db';
import { isAnonRateLimited } from '@/lib/rate-limit/tenant-rate-limit';
import { buildSystemPrompt, type KnowledgeEntry } from '@/lib/ai/system-prompt-builder';
import { historyWithGreeting, widgetGreetingFromConfig } from '@/lib/widget/greeting';
import { buildTurnKnowledge } from '@/lib/ai/widget-knowledge';
import { describeTenantPromptProfileFailure, loadTenantPromptProfile } from '@/core/tenant/prompt-profile';
import { getTenantKnowledgeContext, type KnowledgeItem } from '@/lib/reseller/tenant-knowledge-engine';
import { CHAT_MESSAGE_MAX_CHARS } from '@/lib/security/public-ai-limits';
import { loadWidgetCostSettings } from '@/lib/billing/widget-settings';
import { beginWidgetTurn, logUsageCost, recordUsage, type WidgetTurn } from '@/lib/billing/usage';
import { scheduleUsageAlert } from '@/lib/billing/usage-alerts';
import { captureLeadFromMessage } from '@/lib/booking/visitor-lead';
import type { UpsertLeadResult } from '@/lib/booking/lead-dedup';

const RequestSchema = z.object({
  text: z.string(),
  tenantId: z.string().min(1),
  /** The thread id the server issued on an earlier turn; absent on the first. */
  conversationId: z.string().nullish(),
});

type ChatTurn = Extract<WidgetTurn, { ok: true }>;

function clientIp(req: NextRequest): string {
  const fwd = req.headers.get('x-forwarded-for');
  if (fwd) return fwd.split(',')[0]?.trim() || 'unknown';
  return req.headers.get('x-real-ip') ?? 'unknown';
}

/**
 * Deterministic greeting sanitizer.
 *
 * The LLM occasionally re-introduces itself mid-conversation despite the
 * system prompt instruction. This function strips any leading introductory
 * greeting from follow-up turns so the UI never shows a second "Hey there!
 * I'm [business]'s virtual assistant…" after the first message.
 *
 * Only fires when messageCount > 2 (i.e. there is already at least one
 * prior exchange — the initial greeting message + one user message).
 */
function sanitizeOngoingResponse(responseText: string, messageCount: number): string {
  if (messageCount > 2) {
    // Matches greetings like:
    //   "Hey there! I'm Demo Business's virtual assistant. What can I help you with today?"
    //   "Hello! I'm Demo Business's virtual assistant, powered by Acme Digital."
    //   "Hi! I'm Acme's AI assistant. How can I help?"
    const introPattern =
      /^(?:Hey there!|Hello!|Hi!)\s+I'm\s+[^.!?]+(?:assistant|virtual assistant)[^.!?]*[.!?]\s*(?:What can I help you with(?: today)?[?!]\s*)?/i;
    return responseText.replace(introPattern, '').trim();
  }
  return responseText;
}

/**
 * Booking-intent detection for the public widget surface.
 *
 * The widget client (ChatWidget.tsx) keys off `data.actionType ===
 * 'SYSTEM_BOOKING_CAPTURE'` to show the booking intake UI and persist the
 * lead. This runs BEFORE the Groq/LLM call in POST() — if it fires, the
 * endpoint returns the deterministic intake script immediately and never
 * touches the model. That avoids the failure mode where the LLM returns raw
 * conversational analysis (e.g. "User wants to book an appointment. Must use
 * booking intake script.") instead of the structured action, which triggers
 * output_parse_failed / 500 errors and silently drops the capture.
 *
 * Intentionally conservative (only high-confidence phrases) to avoid false
 * positives on casual mentions like "I booked a flight last week".
 */
const BOOKING_INTENT_PATTERNS = [
  /\b(book|schedule|set up|arrange|make)\s+(an?\s+)?(appointment|booking|call|consultation|consult|demo|meeting)\b/i,
  /\b(want|would like|need|like)\s+(to\s+)?(book|schedule|speak|talk|consult|meet)\b/i,
  /\b(can we|could we|let'?s)\s+(schedule|book|set up|arrange)\b/i,
  /\b(appointment|booking|consultation|demo)\s+(request|booking|inquiry|intent)\b/i,
];

function detectBookingIntent(message: string): boolean {
  return BOOKING_INTENT_PATTERNS.some((re) => re.test(message));
}

/**
 * Build the deterministic booking-capture response payload for the public
 * widget surface. Mirrors the shape the widget client expects (see
 * ChatWidget.tsx "Jill capture" branch) so the UI renders the intake prompt
 * and persists the lead even when the LLM returns unstructured text.
 */
function buildBookingCaptureResponse(): {
  actionType: string;
  summary: string;
  payload: Record<string, null>;
} {
  return {
    actionType: 'SYSTEM_BOOKING_CAPTURE',
    summary:
      'I can get that scheduled for you right away! What is your name and the best phone number to reach you on, and I\'ll have our team lock in your slot immediately.',
    payload: {
      firstName: null,
      phone: null,
      treatment: null,
      preferredDate: null,
      preferredTime: null,
      notes: null,
    },
  };
}

/**
 * The last `limit` messages of a thread, oldest first, in the model's roles:
 * the visitor is the user; the AI and any person replying from the live inbox
 * are the assistant.
 */
async function loadThreadHistory(
  tenantInternalId: string,
  threadId: string,
  limit: number,
): Promise<Array<{ role: 'user' | 'assistant'; content: string }>> {
  if (limit <= 0) return [];
  const { data, error } = await supabaseAdmin
    .from('chat_messages')
    .select('message, role, created_at')
    .eq('tenant_id', tenantInternalId)
    .eq('conversation_id', threadId)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) {
    throw new Error(`thread history could not be read: ${error.message}`);
  }
  const rows = (data ?? []) as Array<{ message: string | null; role: string | null }>;
  return rows
    .filter((row): row is { message: string; role: string | null } => typeof row.message === 'string' && row.message.trim() !== '')
    .reverse()
    .map((row) => ({ role: row.role === 'visitor' ? 'user' : 'assistant', content: row.message }));
}

async function loadKnowledgeEntries(tenantInternalId: string): Promise<KnowledgeEntry[]> {
  try {
    const { items, error } = await getTenantKnowledgeContext(tenantInternalId, supabaseAdmin);
    if (error || !items) return [];
    return items.map((item: KnowledgeItem): KnowledgeEntry => ({
      title: item.title,
      content: item.content,
      category: item.category ?? null,
    }));
  } catch {
    // The knowledge base is optional; the assistant answers without it.
    return [];
  }
}

async function saveMessage(tenantInternalId: string, threadId: string, role: 'visitor' | 'agent', message: string) {
  const { error } = await supabaseAdmin.from('chat_messages').insert({
    tenant_id: tenantInternalId,
    sender_id: null,
    message,
    role,
    channel: 'widget',
    conversation_id: threadId,
  });
  if (error) {
    console.error(`[widget/chat/process] ${role} message not saved:`, error.message);
  }
}

/**
 * Records the conversation once a reply went out, and schedules the usage
 * email when the account just reached 80% or 100%. A failure here is logged;
 * the visitor already has the reply.
 */
async function recordConversation(turn: ChatTurn, tenantInternalId: string, appOrigin: string) {
  if (!turn.accountId) return;
  try {
    const result = await recordUsage({
      accountId: turn.accountId,
      tenantId: tenantInternalId,
      metric: 'conversation',
      quantity: 1,
      conversationKey: turn.conversationKey,
    });
    if (result.alert) {
      scheduleUsageAlert({ accountId: turn.accountId, metric: 'conversation', alert: result.alert, appOrigin });
    }
  } catch (err) {
    console.error('[widget/chat/process] usage not recorded:', err instanceof Error ? err.message : err);
  }
}

export async function POST(request: NextRequest) {
  try {
    const apiKey = process.env.GROQ_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        { error: 'AI service not configured' },
        { status: 500 }
      );
    }

    const parsedBody = RequestSchema.safeParse(await request.json().catch(() => null));
    if (!parsedBody.success) {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }
    const { tenantId, conversationId } = parsedBody.data;
    const userMessage = parsedBody.data.text.trim();
    if (!userMessage) {
      return NextResponse.json({ error: 'Message is required' }, { status: 400 });
    }
    if (userMessage.length > CHAT_MESSAGE_MAX_CHARS) {
      return NextResponse.json(
        { error: `Message must be ${CHAT_MESSAGE_MAX_CHARS} characters or fewer` },
        { status: 400 },
      );
    }

    // ── Rate Limiting (IP-based for anonymous visitors) ─────────────────
    const ip = clientIp(request);
    const rateLimitCheck = await isAnonRateLimited(tenantId, ip);
    if (rateLimitCheck.limited) {
      return NextResponse.json(
        { error: 'Rate limited. Please try again later.' },
        { status: 429 }
      );
    }

    // ── Tenant Resolution ──────────────────────────────────────────────
    const tenant = await getTenantBySlug(tenantId, supabaseAdmin);
    if (!tenant) {
      return NextResponse.json({ error: 'Unknown tenant' }, { status: 404 });
    }

    // The reply is built from the tenant's prompt profile (identity, persona,
    // widget config and the reseller credited as provider), the same loader
    // every other AI route uses. A failed lookup is reported, never answered
    // with a nameless generic prompt.
    const profileResult = await loadTenantPromptProfile(supabaseAdmin, tenant.id);
    if (!profileResult.ok) {
      console.error(
        '[widget/chat/process] tenant prompt profile unavailable:',
        describeTenantPromptProfileFailure(profileResult),
      );
      return NextResponse.json({ error: 'Assistant is unavailable right now' }, { status: 503 });
    }

    // ── Cost limits (platform_settings) ────────────────────────────────
    // Missing or invalid settings stop the widget loudly instead of falling
    // back to an unbounded prompt.
    let settings;
    try {
      settings = await loadWidgetCostSettings();
    } catch (err) {
      console.error('[widget/chat/process] widget cost settings unavailable:', err instanceof Error ? err.message : err);
      return NextResponse.json({ error: 'Assistant is unavailable right now' }, { status: 503 });
    }

    // ── Turn and conversation (server-counted) ─────────────────────────
    const turn = await beginWidgetTurn(tenant.id, conversationId ?? null, ip);
    if (!turn.ok) {
      if (turn.mode === 'thread_limit') {
        return NextResponse.json(
          { error: 'Rate limited. Please try again later.' },
          { status: 429 },
        );
      }
      // No conversation left on the account, or this thread reached its
      // turn limit: the widget shows its lead form so the visitor can still
      // leave their details. The model is not called.
      return NextResponse.json({
        success: false,
        mode: 'lead_form',
        reason: turn.mode,
        conversationId: turn.threadId,
      });
    }
    const threadId = turn.threadId;
    const appOrigin = request.nextUrl.origin;

    // History comes from the thread on the server, read before this turn's
    // message is saved: the last widget_history_messages messages.
    // A new thread starts with the greeting the widget showed the visitor, so
    // the model knows it has already said hello.
    const priorMessages = historyWithGreeting(
      await loadThreadHistory(tenant.id, threadId, settings.historyMessages),
      widgetGreetingFromConfig(profileResult.profile.widget_config),
    );
    const previousVisitorMessage =
      [...priorMessages].reverse().find((m) => m.role === 'user')?.content ?? null;

    await saveMessage(tenant.id, threadId, 'visitor', userMessage);

    // ── Lead capture ───────────────────────────────────────────────────
    // A message carrying a phone number becomes a LEAD (deduplicated by
    // phone). A failure is logged and never interrupts the reply.
    let lead: UpsertLeadResult | null = null;
    try {
      lead = await captureLeadFromMessage({ tenantInternalId: tenant.id, threadId, message: userMessage });
    } catch (err) {
      console.error('[widget/chat/process] lead capture failed:', err instanceof Error ? err.message : err);
    }

    // ── Early Booking-Intent Detection (BEFORE the LLM call) ──────────
    // The widget client keys off `actionType === 'SYSTEM_BOOKING_CAPTURE'`
    // to show the booking intake UI and persist the lead. Detecting intent
    // deterministically on the visitor's input BEFORE spending a Groq call
    // makes booking capture reliable and cheap: the intake script is returned
    // immediately, with no model involvement. It is still a visitor turn, so
    // it counts toward the conversation like any other reply.
    if (detectBookingIntent(userMessage)) {
      const bookingResponse = buildBookingCaptureResponse();
      await saveMessage(tenant.id, threadId, 'agent', bookingResponse.summary);
      await recordConversation(turn, tenant.id, appOrigin);
      return NextResponse.json({
        success: true,
        mode: 'chat',
        conversationId: threadId,
        response: bookingResponse.summary,
        summary: bookingResponse.summary,
        actionType: bookingResponse.actionType,
        payload: bookingResponse.payload,
        lead,
      });
    }

    // ── System Prompt (PUBLIC SURFACE, identical on every turn) ────────
    // The knowledge base is not inlined: the system prompt only says where
    // it arrives, and the entries chosen for this turn follow in their own
    // message, so the system prompt's bytes never change between turns.
    const knowledgeEntries = await loadKnowledgeEntries(tenant.id);
    const systemPrompt = buildSystemPrompt(
      profileResult.profile,
      {}, // No client branding for public widget
      {}, // No memories for anonymous visitors
      'public', // ← PUBLIC SURFACE BOUNDARY
      knowledgeEntries,
      'per-turn',
    );
    const turnKnowledge = buildTurnKnowledge({
      entries: knowledgeEntries,
      latestMessage: userMessage,
      previousMessage: previousVisitorMessage,
      charBudget: settings.kbCharBudget,
    });

    // ── AI Completion (Groq) ───────────────────────────────────────────
    const groq = new Groq({ apiKey });
    const completion = await groq.chat.completions.create({
      model: settings.model,
      reasoning_effort: settings.reasoningEffort,
      messages: [
        { role: 'system', content: systemPrompt },
        ...priorMessages,
        ...(turnKnowledge ? [{ role: 'system' as const, content: turnKnowledge }] : []),
        { role: 'user', content: userMessage },
      ],
      temperature: 0.7,
      max_tokens: 900,
      stream: false,
    });

    // What the turn cost to serve, whatever came back.
    const usage = completion.usage;
    await logUsageCost({
      account_id: turn.accountId,
      tenant_id: tenant.id,
      conversation_id: threadId,
      turn_index: turn.turnIndex,
      model: completion.model || settings.model,
      prompt_tokens: usage?.prompt_tokens ?? null,
      cached_tokens: usage?.prompt_tokens_details?.cached_tokens ?? null,
      completion_tokens: usage?.completion_tokens ?? null,
      reasoning_tokens: usage?.completion_tokens_details?.reasoning_tokens ?? null,
      tts_characters: null,
      stt_seconds: null,
    });

    const rawAiResponse = completion.choices[0]?.message?.content || '';

    if (!rawAiResponse.trim()) {
      return NextResponse.json(
        { error: 'Failed to generate response' },
        { status: 500 }
      );
    }

    // ── Greeting Sanitizer ─────────────────────────────────────────────
    // Deterministically strip any accidental re-introduction on follow-up
    // turns — the LLM prompt alone cannot guarantee this 100% of the time.
    // messageCount = prior messages + the incoming visitor message.
    const aiResponse = sanitizeOngoingResponse(rawAiResponse.trim(), priorMessages.length + 1).trim();

    await saveMessage(tenant.id, threadId, 'agent', aiResponse);
    await recordConversation(turn, tenant.id, appOrigin);

    return NextResponse.json({
      success: true,
      mode: 'chat',
      conversationId: threadId,
      response: aiResponse,
      summary: aiResponse,
      actionType: 'CLIENT_NOP',
      payload: {},
      lead,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Internal server error';
    console.error('[API_WIDGET_CHAT_PROCESS_ERROR]:', message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
