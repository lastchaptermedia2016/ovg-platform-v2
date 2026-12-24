import { z } from 'zod';
import { supabaseAdmin } from '@/lib/supabase/admin';
import type { UsageCostLogInsert, UsageMetricKey } from '@/types/database';
import { getTenantAccountId, getUsageState } from './entitlements';

/**
 * Metering for the public widget: starting a visitor turn, recording what was
 * used, and logging what it cost to serve. The database functions
 * (widget_begin_turn, record_usage) hold the rules and the locks; this module
 * calls them and checks their answers. Server only.
 */

export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UsageError';
  }
}

export type UsageAlert = 'eighty' | 'hundred';

const uuid = z.string().uuid();

const TurnStartedSchema = z.object({
  ok: z.literal(true),
  mode: z.literal('chat'),
  thread_id: uuid,
  new_thread: z.boolean(),
  turn_index: z.number().int().min(1),
  conversation_key: z.string().min(1),
  new_conversation: z.boolean(),
  account_id: uuid.nullable(),
  capped: z.boolean(),
});

const TurnRefusedSchema = z.object({
  ok: z.literal(false),
  mode: z.enum(['lead_form', 'thread_cap', 'thread_limit']),
  thread_id: uuid.nullable(),
  account_id: uuid.nullable(),
  capped: z.boolean(),
});

const BeginTurnSchema = z.discriminatedUnion('ok', [TurnStartedSchema, TurnRefusedSchema]);

export type WidgetTurn =
  | {
      ok: true;
      threadId: string;
      newThread: boolean;
      turnIndex: number;
      conversationKey: string;
      newConversation: boolean;
      accountId: string | null;
      capped: boolean;
    }
  | {
      ok: false;
      /**
       * lead_form: the account has no conversation left, so a new one is
       * refused. thread_cap: the thread reached its turn limit. thread_limit:
       * this visitor started too many threads today.
       */
      mode: 'lead_form' | 'thread_cap' | 'thread_limit';
      threadId: string | null;
      accountId: string | null;
    };

/**
 * Starts one visitor turn (public.widget_begin_turn). An unknown or missing
 * thread id starts a new thread, whose id the caller hands back to the widget.
 */
export async function beginWidgetTurn(
  tenantId: string,
  threadId: string | null,
  visitorIp: string,
): Promise<WidgetTurn> {
  const { data, error } = await supabaseAdmin.rpc('widget_begin_turn', {
    p_tenant: tenantId,
    p_thread: threadId && uuid.safeParse(threadId).success ? threadId : null,
    p_ip: visitorIp,
  });
  if (error) {
    throw new UsageError(`widget_begin_turn failed: ${error.message}`);
  }
  const parsed = BeginTurnSchema.safeParse(data);
  if (!parsed.success) {
    throw new UsageError('widget_begin_turn returned an unexpected shape');
  }
  const turn = parsed.data;
  if (turn.ok) {
    return {
      ok: true,
      threadId: turn.thread_id,
      newThread: turn.new_thread,
      turnIndex: turn.turn_index,
      conversationKey: turn.conversation_key,
      newConversation: turn.new_conversation,
      accountId: turn.account_id,
      capped: turn.capped,
    };
  }
  return { ok: false, mode: turn.mode, threadId: turn.thread_id, accountId: turn.account_id };
}

const RecordUsageSchema = z.object({
  recorded: z.boolean(),
  remaining: z.number().int().min(0).nullable(),
  alert: z.enum(['eighty', 'hundred']).nullable(),
});

export interface RecordedUsage {
  recorded: boolean;
  remaining: number | null;
  alert: UsageAlert | null;
}

export interface UsageRecord {
  accountId: string;
  tenantId: string | null;
  metric: UsageMetricKey;
  quantity: number;
  /** Required for a conversation: the key widget_begin_turn returned. */
  conversationKey?: string | null;
}

/** Records usage once the reply or audio was delivered (public.record_usage). */
export async function recordUsage(record: UsageRecord): Promise<RecordedUsage> {
  const { data, error } = await supabaseAdmin.rpc('record_usage', {
    p_account: record.accountId,
    p_tenant: record.tenantId,
    p_metric: record.metric,
    p_quantity: record.quantity,
    p_conversation: record.conversationKey ?? null,
  });
  if (error) {
    throw new UsageError(`record_usage failed: ${error.message}`);
  }
  const parsed = RecordUsageSchema.safeParse(data);
  if (!parsed.success) {
    throw new UsageError('record_usage returned an unexpected shape');
  }
  return parsed.data;
}

/** Writes one row of serving cost. A failure is logged, never shown to the visitor. */
export async function logUsageCost(row: UsageCostLogInsert): Promise<void> {
  const { error } = await supabaseAdmin.from('usage_cost_log').insert(row);
  if (error) {
    console.error('[usage] usage_cost_log insert failed:', error.message);
  }
}

export type VoiceAllowance =
  | { ok: true; accountId: string | null; capped: boolean }
  | { ok: false; accountId: string };

/**
 * Whether a tenant's account still has voice time. Accounts that are not
 * capped, and tenants without an account, always do.
 */
export async function checkVoiceAllowance(tenantId: string): Promise<VoiceAllowance> {
  const accountId = await getTenantAccountId(tenantId);
  if (!accountId) return { ok: true, accountId: null, capped: false };
  const state = await getUsageState(accountId);
  if (!state.capped) return { ok: true, accountId, capped: false };
  const remaining = state.metrics.voice_second.remaining ?? 0;
  return remaining > 0 ? { ok: true, accountId, capped: true } : { ok: false, accountId };
}

/** The cost-log fields of one voice request. */
export interface VoiceCost {
  model: string | null;
  sttSeconds?: number | null;
  ttsCharacters?: number | null;
}

/**
 * Meters voice for an anonymous widget visitor: the cost row always, the voice
 * seconds against the account when it has one, and the usage email when this
 * use crossed 80% or 100%. Never throws; the visitor already has the audio or
 * transcript.
 */
export async function meterWidgetVoice(input: {
  tenantId: string;
  accountId: string | null;
  seconds: number;
  cost: VoiceCost;
  onAlert: (alert: UsageAlert) => void;
}): Promise<void> {
  await logUsageCost({
    account_id: input.accountId,
    tenant_id: input.tenantId,
    conversation_id: null,
    turn_index: null,
    model: input.cost.model,
    prompt_tokens: null,
    cached_tokens: null,
    completion_tokens: null,
    reasoning_tokens: null,
    tts_characters: input.cost.ttsCharacters ?? null,
    stt_seconds: input.cost.sttSeconds ?? null,
  });
  const quantity = Math.ceil(input.seconds);
  if (!input.accountId || !Number.isFinite(quantity) || quantity <= 0) return;
  try {
    const result = await recordUsage({
      accountId: input.accountId,
      tenantId: input.tenantId,
      metric: 'voice_second',
      quantity,
    });
    if (result.alert) input.onAlert(result.alert);
  } catch (err) {
    console.error('[usage] voice usage not recorded:', err instanceof Error ? err.message : err);
  }
}
