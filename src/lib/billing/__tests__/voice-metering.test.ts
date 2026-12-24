import { describe, it, expect, vi, beforeEach } from 'vitest';

const rpc = vi.fn();
const insert = vi.fn().mockResolvedValue({ error: null });
const tenantAccount = { value: 'account-1' as string | null };

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: {
    rpc: (...args: unknown[]) => rpc(...args),
    from: (table: string) => {
      if (table === 'usage_cost_log') return { insert };
      if (table === 'tenants') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: () => Promise.resolve({ data: { billing_account_id: tenantAccount.value }, error: null }),
            }),
          }),
        };
      }
      throw new Error(`unexpected table ${table}`);
    },
  },
}));

import { checkVoiceAllowance, meterWidgetVoice } from '../usage';

function usageState(capped: boolean, voiceRemaining: number | null) {
  return {
    capped,
    status: capped ? 'active' : 'managed',
    plan_key: capped ? 'starter' : null,
    period_start: '2026-12-01T00:00:00Z',
    period_end: '2027-01-01T00:00:00Z',
    metrics: {
      conversation: { included: 300, used: 0, credit_remaining: 0, remaining: 300 },
      voice_second: { included: capped ? 1800 : null, used: 0, credit_remaining: 0, remaining: voiceRemaining },
    },
  };
}

beforeEach(() => {
  rpc.mockReset();
  insert.mockClear();
  tenantAccount.value = 'account-1';
});

describe('checkVoiceAllowance', () => {
  it('turns voice off when a capped account has no voice time left', async () => {
    rpc.mockResolvedValue({ data: usageState(true, 0), error: null });
    expect(await checkVoiceAllowance('tenant-1')).toEqual({ ok: false, accountId: 'account-1' });
  });

  it('allows voice while time is left', async () => {
    rpc.mockResolvedValue({ data: usageState(true, 30), error: null });
    expect(await checkVoiceAllowance('tenant-1')).toEqual({ ok: true, accountId: 'account-1', capped: true });
  });

  it('never stops a reseller-managed client', async () => {
    rpc.mockResolvedValue({ data: usageState(false, null), error: null });
    expect(await checkVoiceAllowance('tenant-1')).toEqual({ ok: true, accountId: 'account-1', capped: false });
  });

  it('allows a tenant with no billing account', async () => {
    tenantAccount.value = null;
    expect(await checkVoiceAllowance('tenant-1')).toEqual({ ok: true, accountId: null, capped: false });
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe('meterWidgetVoice', () => {
  it('logs the cost and records whole voice seconds, adding up across requests', async () => {
    rpc.mockResolvedValue({ data: { recorded: true, remaining: 100, alert: null }, error: null });
    const onAlert = vi.fn();
    await meterWidgetVoice({ tenantId: 'tenant-1', accountId: 'account-1', seconds: 4.2, cost: { model: 'whisper', sttSeconds: 4.2 }, onAlert });
    await meterWidgetVoice({ tenantId: 'tenant-1', accountId: 'account-1', seconds: 2, cost: { model: 'orpheus', ttsCharacters: 80 }, onAlert });
    const quantities = rpc.mock.calls.map((call) => (call[1] as { p_quantity: number }).p_quantity);
    expect(quantities).toEqual([5, 2]);
    expect(rpc.mock.calls.every((call) => (call[1] as { p_metric: string }).p_metric === 'voice_second')).toBe(true);
    expect(insert).toHaveBeenCalledTimes(2);
    expect(insert.mock.calls[1][0]).toMatchObject({ model: 'orpheus', tts_characters: 80, stt_seconds: null });
    expect(onAlert).not.toHaveBeenCalled();
  });

  it('passes on an alert once the database reports one', async () => {
    rpc.mockResolvedValue({ data: { recorded: true, remaining: 0, alert: 'hundred' }, error: null });
    const onAlert = vi.fn();
    await meterWidgetVoice({ tenantId: 'tenant-1', accountId: 'account-1', seconds: 3, cost: { model: 'whisper' }, onAlert });
    expect(onAlert).toHaveBeenCalledWith('hundred');
  });

  it('never throws when recording fails', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'boom' } });
    await expect(
      meterWidgetVoice({ tenantId: 'tenant-1', accountId: 'account-1', seconds: 3, cost: { model: 'whisper' }, onAlert: vi.fn() }),
    ).resolves.toBeUndefined();
  });
});
