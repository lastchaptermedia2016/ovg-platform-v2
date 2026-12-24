// Phase 4 contract for the public widget chat route: the server counts turns,
// refuses before the model at the cap, bounds what the model receives and
// records usage only after a reply.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

process.env.GROQ_API_KEY = process.env.GROQ_API_KEY || 'test-groq-key';

// ── In-memory chat_messages ───────────────────────────────────────────────
type Row = { tenant_id: string; conversation_id: string; role: string; message: string; created_at: string };
const store: { rows: Row[] } = { rows: [] };
let clock = 0;

function chatMessagesTable() {
  const filters: Record<string, string> = {};
  let limit = Number.POSITIVE_INFINITY;
  const query = {
    select: () => query,
    eq: (col: string, value: string) => {
      filters[col] = value;
      return query;
    },
    order: () => query,
    limit: (n: number) => {
      limit = n;
      return Promise.resolve({
        data: store.rows
          .filter((r) => r.tenant_id === filters.tenant_id && r.conversation_id === filters.conversation_id)
          .sort((a, b) => b.created_at.localeCompare(a.created_at))
          .slice(0, limit),
        error: null,
      });
    },
    insert: (row: Omit<Row, 'created_at'>) => {
      clock += 1;
      store.rows.push({ ...row, created_at: String(clock).padStart(8, '0') });
      return Promise.resolve({ error: null });
    },
  };
  return query;
}

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: { from: (table: string) => {
    if (table !== 'chat_messages') throw new Error(`unexpected table ${table}`);
    return chatMessagesTable();
  } },
}));

// ── Groq (captures every request) ─────────────────────────────────────────
type GroqRequest = {
  model: string;
  reasoning_effort?: string;
  messages: Array<{ role: string; content: string }>;
};
const groqCalls: GroqRequest[] = [];
vi.mock('groq-sdk', () => {
  class Groq {
    chat = {
      completions: {
        create: vi.fn().mockImplementation((args: GroqRequest) => {
          groqCalls.push(args);
          return Promise.resolve({
            model: args.model,
            choices: [{ message: { content: `Reply ${groqCalls.length}` } }],
            usage: {
              prompt_tokens: 1200,
              completion_tokens: 40,
              prompt_tokens_details: { cached_tokens: 1000 },
              completion_tokens_details: { reasoning_tokens: 12 },
            },
          });
        }),
      },
    };
  }
  return { default: Groq };
});

vi.mock('@/core/tenant/db', () => ({
  getTenantBySlug: vi.fn().mockResolvedValue({ id: 'tenant-internal', tenant_id: 'acme', is_active: true }),
}));
vi.mock('@/lib/rate-limit/tenant-rate-limit', () => ({
  isAnonRateLimited: vi.fn().mockResolvedValue({ limited: false }),
}));
vi.mock('@/core/tenant/prompt-profile', () => ({
  loadTenantPromptProfile: vi.fn().mockResolvedValue({
    ok: true,
    profile: { id: 'tenant-internal', tenant_id: 'acme', name: 'Acme Plumbing', show_ovg_branding: false },
  }),
  describeTenantPromptProfileFailure: vi.fn(),
}));
vi.mock('@/lib/reseller/tenant-knowledge-engine', () => ({
  getTenantKnowledgeContext: vi.fn().mockResolvedValue({
    items: [
      { title: 'Opening hours', content: 'We open 8am to 5pm on weekdays.', category: 'hours' },
      { title: 'Geyser repairs', content: 'We repair and replace geysers across Pretoria.', category: 'services' },
    ],
    error: null,
  }),
}));
vi.mock('@/lib/billing/widget-settings', () => ({
  loadWidgetCostSettings: vi.fn(),
}));
vi.mock('@/lib/billing/usage', () => ({
  beginWidgetTurn: vi.fn(),
  logUsageCost: vi.fn().mockResolvedValue(undefined),
  recordUsage: vi.fn().mockResolvedValue({ recorded: true, remaining: 10, alert: null }),
}));
vi.mock('@/lib/billing/usage-alerts', () => ({ scheduleUsageAlert: vi.fn() }));
vi.mock('@/lib/booking/visitor-lead', () => ({ captureLeadFromMessage: vi.fn().mockResolvedValue(null) }));

import { POST } from '../route';
import { loadWidgetCostSettings } from '@/lib/billing/widget-settings';
import { beginWidgetTurn, logUsageCost, recordUsage } from '@/lib/billing/usage';
import { scheduleUsageAlert } from '@/lib/billing/usage-alerts';

const THREAD = '11111111-1111-4111-8111-111111111111';
const mockSettings = vi.mocked(loadWidgetCostSettings);
const mockBegin = vi.mocked(beginWidgetTurn);
const mockLog = vi.mocked(logUsageCost);
const mockRecord = vi.mocked(recordUsage);

function send(text: string, conversationId: string | null = THREAD): Promise<Response> {
  return POST(
    new NextRequest('http://localhost/api/widget/chat/process', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.7' },
      body: JSON.stringify({ text, tenantId: 'acme', conversationId }),
    }),
  );
}

let turnIndex = 0;
beforeEach(() => {
  vi.clearAllMocks();
  store.rows = [];
  groqCalls.length = 0;
  turnIndex = 0;
  mockSettings.mockResolvedValue({
    kbCharBudget: 6000,
    historyMessages: 8,
    reasoningEffort: 'low',
    model: 'openai/gpt-oss-20b',
  });
  mockBegin.mockImplementation(async () => {
    turnIndex += 1;
    return {
      ok: true,
      threadId: THREAD,
      newThread: turnIndex === 1,
      turnIndex,
      conversationKey: `${THREAD}:1`,
      newConversation: turnIndex === 1,
      accountId: 'account-1',
      capped: true,
    };
  });
  mockRecord.mockResolvedValue({ recorded: true, remaining: 10, alert: null });
});

describe('POST /api/widget/chat/process — usage caps', () => {
  it('shows the lead form at the cap without calling the model or recording usage', async () => {
    mockBegin.mockResolvedValueOnce({ ok: false, mode: 'lead_form', threadId: THREAD, accountId: 'account-1' });
    const res = await send('Do you fix geysers?');
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({ success: false, mode: 'lead_form', conversationId: THREAD });
    expect(groqCalls).toHaveLength(0);
    expect(mockRecord).not.toHaveBeenCalled();
    expect(store.rows).toHaveLength(0);
  });

  it('refuses a new thread past the daily limit with 429', async () => {
    mockBegin.mockResolvedValueOnce({ ok: false, mode: 'thread_limit', threadId: null, accountId: 'account-1' });
    const res = await send('Hello', null);
    expect(res.status).toBe(429);
    expect(groqCalls).toHaveLength(0);
  });

  it('records usage only after the reply, for the server-issued conversation', async () => {
    const res = await send('Do you fix geysers?', null);
    const body = await res.json();
    expect(body).toMatchObject({ success: true, mode: 'chat', conversationId: THREAD, response: 'Reply 1' });
    expect(mockRecord).toHaveBeenCalledTimes(1);
    expect(mockRecord).toHaveBeenCalledWith({
      accountId: 'account-1',
      tenantId: 'tenant-internal',
      metric: 'conversation',
      quantity: 1,
      conversationKey: `${THREAD}:1`,
    });
    // Recorded after the model answered and the reply was saved.
    expect(mockRecord.mock.invocationCallOrder[0]).toBeGreaterThan(mockLog.mock.invocationCallOrder[0]);
    expect(store.rows.map((r) => r.role)).toEqual(['visitor', 'agent']);
  });

  it('stops with 503 when the cost settings are missing, before the model', async () => {
    mockSettings.mockRejectedValueOnce(new Error('widget_model is not set'));
    const res = await send('Hello');
    expect(res.status).toBe(503);
    expect(mockBegin).not.toHaveBeenCalled();
    expect(mockRecord).not.toHaveBeenCalled();
    expect(groqCalls).toHaveLength(0);
  });

  it('schedules the usage email when recording crosses an alert', async () => {
    mockRecord.mockResolvedValueOnce({ recorded: true, remaining: 2, alert: 'eighty' });
    await send('Hello');
    expect(vi.mocked(scheduleUsageAlert)).toHaveBeenCalledWith(
      expect.objectContaining({ accountId: 'account-1', metric: 'conversation', alert: 'eighty' }),
    );
  });

  it('sends the model only the last 8 messages of the thread', async () => {
    for (let i = 1; i <= 6; i += 1) {
      await send(`Question ${i}`);
    }
    const last = groqCalls[groqCalls.length - 1];
    const history = last.messages.slice(1, -1).filter((m) => !m.content.startsWith('=== KNOWLEDGE FOR THIS TURN ==='));
    expect(history).toHaveLength(8);
    expect(history[0]).toEqual({ role: 'user', content: 'Question 2' });
    expect(history[history.length - 1]).toEqual({ role: 'assistant', content: 'Reply 5' });
    expect(last.messages[last.messages.length - 1]).toEqual({ role: 'user', content: 'Question 6' });
  });

  it('keeps the system prompt byte-identical across turns', async () => {
    await send('Do you fix geysers?');
    await send('When are you open?');
    expect(groqCalls).toHaveLength(2);
    expect(groqCalls[0].messages[0].role).toBe('system');
    expect(groqCalls[1].messages[0].content).toBe(groqCalls[0].messages[0].content);
    // The knowledge chosen for the turn travels in its own message.
    const knowledge = (call: GroqRequest) =>
      call.messages.find((m) => m.content.startsWith('=== KNOWLEDGE FOR THIS TURN ==='))?.content ?? '';
    expect(knowledge(groqCalls[1]).indexOf('Opening hours')).toBeLessThan(knowledge(groqCalls[1]).indexOf('Geyser'));
  });

  it('uses the model and reasoning effort from platform_settings and logs the cost every turn', async () => {
    mockSettings.mockResolvedValue({
      kbCharBudget: 6000,
      historyMessages: 8,
      reasoningEffort: 'medium',
      model: 'openai/gpt-oss-120b',
    });
    await send('Hello');
    await send('Do you fix geysers?');
    expect(groqCalls.map((c) => [c.model, c.reasoning_effort])).toEqual([
      ['openai/gpt-oss-120b', 'medium'],
      ['openai/gpt-oss-120b', 'medium'],
    ]);
    expect(mockLog).toHaveBeenCalledTimes(2);
    expect(mockLog).toHaveBeenNthCalledWith(2, {
      account_id: 'account-1',
      tenant_id: 'tenant-internal',
      conversation_id: THREAD,
      turn_index: 2,
      model: 'openai/gpt-oss-120b',
      prompt_tokens: 1200,
      cached_tokens: 1000,
      completion_tokens: 40,
      reasoning_tokens: 12,
      tts_characters: null,
      stt_seconds: null,
    });
  });
});
