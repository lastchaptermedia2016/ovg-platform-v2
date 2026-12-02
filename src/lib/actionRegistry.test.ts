import { describe, it, expect, vi } from 'vitest';

// The dispatch module imports server-only Supabase factories at module scope.
// Replace them wholesale so the test env needs no Supabase env vars; the
// function under test receives an injected client anyway.
vi.mock('@/lib/supabase/admin', () => ({
  // Only touched by the fire-and-forget reseller propagation, which swallows
  // its own errors — a stub without `from` is enough.
  supabaseAdmin: {},
}));
vi.mock('@/lib/auth/server', () => ({
  createAuthClient: vi.fn(),
}));

import { dispatchUpdateStudioConfig } from './actionRegistry';
import { createAuthClient } from '@/lib/auth/server';
import type { ActionContext } from './actionRegistry';

/** Mirrors the non-exported type used by the injectable supabase param. */
type AuthSupabaseClient = Awaited<ReturnType<typeof createAuthClient>>;

/**
 * Minimal chainable Supabase query-builder fake. `from('tenants')` is called
 * twice per dispatch: (1) load current widget_config via maybeSingle, and
 * (2) persist the merged config via update().eq(). `update()` payloads are
 * captured for assertions.
 */
function makeFakeSupabase(existingConfig: Record<string, unknown>) {
  const updatePayloads: Array<Record<string, unknown>> = [];
  const maybeSingleResults = [
    { data: { id: 'tenant-1', widget_config: existingConfig }, error: null },
    { data: { reseller_id: null }, error: null },
  ];

  const builder = {
    select: () => builder,
    or: () => builder,
    eq: () => builder,
    update: (payload: Record<string, unknown>) => {
      updatePayloads.push(payload);
      return builder;
    },
    maybeSingle: () => Promise.resolve(maybeSingleResults.shift()),
  };

  return {
    client: { from: () => builder },
    updatePayloads,
  };
}

const ctx: ActionContext = {
  userId: 'user-1',
  tenantId: '96050056-eb67-4723-afe8-c03d5ec5a8fc',
  source: 'manual',
};

describe('dispatchUpdateStudioConfig — peek teaser fields', () => {
  it('persists peekMessage/peekCta without clobbering sibling keys', async () => {
    const existingConfig = {
      branding: { primaryColor: '#aa8e5f', widgetPosition: 'bottom-right' },
      greeting: 'Existing greeting',
      suggestedActions: [{ label: 'Quote', actionType: 'message', payload: 'Get a quote' }],
      features: { aiInsightBadge: true },
      integrations: { booking: { enabled: true } },
    };
    const fake = makeFakeSupabase(existingConfig);

    await dispatchUpdateStudioConfig(
      {
        peekMessage: 'Looking for hardware? Ask our concierge.',
        peekCta: 'Ask us →',
      },
      ctx,
      fake.client as unknown as AuthSupabaseClient
    );

    expect(updatePayloads(fake)).toHaveLength(1);
    const written = updatePayloads(fake)[0].widget_config as Record<string, unknown>;

    // New keys present
    expect(written.peekMessage).toBe('Looking for hardware? Ask our concierge.');
    expect(written.peekCta).toBe('Ask us →');

    // Sibling keys untouched
    expect(written.branding).toEqual(existingConfig.branding);
    expect(written.greeting).toBe('Existing greeting');
    expect(written.suggestedActions).toEqual(existingConfig.suggestedActions);
    expect(written.features).toEqual(existingConfig.features);
    expect(written.integrations).toEqual(existingConfig.integrations);
  });

  it('writes an explicit empty string (clear-to-default) instead of skipping it', async () => {
    const existingConfig = {
      greeting: 'Kept',
      peekMessage: 'Old teaser',
    };
    const fake = makeFakeSupabase(existingConfig);

    await dispatchUpdateStudioConfig(
      { peekMessage: '', peekCta: '' },
      ctx,
      fake.client as unknown as AuthSupabaseClient
    );

    const written = updatePayloads(fake)[0].widget_config as Record<string, unknown>;
    expect(written.peekMessage).toBe('');
    expect(written.peekCta).toBe('');
    expect(written.greeting).toBe('Kept');
  });

  it('leaves peek keys untouched when the payload omits them (legacy callers)', async () => {
    const existingConfig = {
      greeting: 'Kept',
      peekMessage: 'Untouched teaser',
      branding: { primaryColor: '#0097b2' },
    };
    const fake = makeFakeSupabase(existingConfig);

    await dispatchUpdateStudioConfig(
      { greeting: 'New greeting' },
      ctx,
      fake.client as unknown as AuthSupabaseClient
    );

    const written = updatePayloads(fake)[0].widget_config as Record<string, unknown>;
    expect(written.peekMessage).toBe('Untouched teaser');
    expect(written.greeting).toBe('New greeting');
    expect(written.branding).toEqual(existingConfig.branding);
  });
});

function updatePayloads(fake: ReturnType<typeof makeFakeSupabase>) {
  return fake.updatePayloads;
}
