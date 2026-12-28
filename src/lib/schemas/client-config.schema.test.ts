import { describe, it, expect } from 'vitest';
import {
  safeParseClientWidgetStudio,
  ClientAIPersonaSchema,
  ClientWidgetStudioSchema,
  ClientLayerConfigSchema,
} from './client-config.schema';

describe('ClientAIPersonaSchema — personaMode support', () => {
  it('accepts a persona-only payload (voice path)', () => {
    const result = safeParseClientWidgetStudio({ aiPersona: { personaMode: 'concierge' } });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.aiPersona?.personaMode).toBe('concierge');
    }
  });

  it('accepts a sales persona-only payload', () => {
    const result = safeParseClientWidgetStudio({ aiPersona: { personaMode: 'sales' } });
    expect(result.success).toBe(true);
  });

  it('rejects an invalid personaMode value', () => {
    const result = ClientAIPersonaSchema.safeParse({ personaMode: 'banana' });
    expect(result.success).toBe(false);
  });

  it('no longer requires name/voiceId for persona-only saves', () => {
    const result = ClientAIPersonaSchema.safeParse({ personaMode: 'sales' });
    expect(result.success).toBe(true);
  });

  it('still validates a full persona with name + voiceId', () => {
    const result = ClientAIPersonaSchema.safeParse({
      name: 'Zeeder',
      voiceId: 'voice-123',
      personality: 'professional',
      personaMode: 'concierge',
    });
    expect(result.success).toBe(true);
  });

  it('coerces empty-string optional fields (from toCanonicalAIPersona) to undefined', () => {
    // Simulates persona/page.tsx sending { name, voiceId: '', personaMode }.
    const result = safeParseClientWidgetStudio({
      aiPersona: {
        name: 'Concierge Assistant',
        voiceId: '',
        personaMode: 'concierge',
      },
    });
    expect(result.success).toBe(true);
  });
});

describe('ClientWidgetStudioSchema — features block (AI add-ons)', () => {
  // Regression lock for the silent-drop bug fixed in dispatchUpdateStudioConfig.
  // The Zeeder reseller studio (ClientBrandingStudio.tsx:928-948) reads
  // widget_config.features by key, so the schema that governs the persisted
  // shape MUST preserve every features flag rather than dropping it on parse.
  const featuresFixture = {
    aiInsightBadge: true,
    aiDesignMirror: true,
    customCss: true,
    customCssCode: '.widget-container { backdrop-filter: blur(12px); }',
  };

  it('parses and preserves the full features block', () => {
    const result = ClientWidgetStudioSchema.safeParse({ features: featuresFixture });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.features).toEqual(featuresFixture);
    }
  });

  it('round-trips features alongside branding + aiPersona (multi-block payload)', () => {
    const config = {
      branding: { primaryColor: '#008080', headerConfig: { type: 'solid', colorStart: '#008080' } },
      aiPersona: { personaMode: 'concierge' },
      features: featuresFixture,
    };
    const result = safeParseClientWidgetStudio(config);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.features).toEqual(featuresFixture);
      expect(result.data.branding?.primaryColor).toBe('#008080');
      expect(result.data.aiPersona?.personaMode).toBe('concierge');
    }
  });

  it('keeps customCssCode so custom CSS injection survives end-to-end', () => {
    const result = safeParseClientWidgetStudio({ features: { customCss: true, customCssCode: '.x{}' } });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.features?.customCss).toBe(true);
      expect(result.data.features?.customCssCode).toBe('.x{}');
    }
  });

  it('defaults each flag to undefined (not false) when omitted', () => {
    const result = ClientWidgetStudioSchema.safeParse({ features: {} });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.features?.aiInsightBadge).toBeUndefined();
      expect(result.data.features?.customCss).toBeUndefined();
    }
  });
});

describe('ClientWidgetStudioSchema — peek teaser fields', () => {
  it('accepts peekMessage and peekCta alongside sibling blocks (multi-block payload)', () => {
    const config = {
      branding: { primaryColor: '#008080' },
      greeting: 'Hello there!',
      peekMessage: 'Looking for hardware? Ask our concierge.',
      peekCta: 'Ask us →',
      suggestedActions: [{ label: 'Quote', actionType: 'message', payload: 'Get a quote' }],
      features: { aiInsightBadge: true },
    };
    const result = safeParseClientWidgetStudio(config);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.peekMessage).toBe('Looking for hardware? Ask our concierge.');
      expect(result.data.peekCta).toBe('Ask us →');
      // Sibling keys survive the parse untouched.
      expect(result.data.greeting).toBe('Hello there!');
      expect(result.data.branding?.primaryColor).toBe('#008080');
      expect(result.data.suggestedActions).toHaveLength(1);
      expect(result.data.features?.aiInsightBadge).toBe(true);
    }
  });

  it('accepts empty strings so blank inputs cleanly clear stored values', () => {
    const result = safeParseClientWidgetStudio({ peekMessage: '', peekCta: '' });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.peekMessage).toBe('');
      expect(result.data.peekCta).toBe('');
    }
  });

  it('defaults both fields to undefined when omitted (legacy payloads)', () => {
    const result = ClientWidgetStudioSchema.safeParse({ greeting: 'Hi' });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.peekMessage).toBeUndefined();
      expect(result.data.peekCta).toBeUndefined();
    }
  });

  it('enforces the 140-char teaser limit (compact popup)', () => {
    const result = safeParseClientWidgetStudio({ peekMessage: 'x'.repeat(141) });
    expect(result.success).toBe(false);
  });

  it('enforces the 60-char CTA limit', () => {
    const result = safeParseClientWidgetStudio({ peekCta: 'x'.repeat(61) });
    expect(result.success).toBe(false);
  });
});

describe('ClientLayerConfigSchema — opacity regression', () => {
  it('accepts opacity of 0 for voice/theme pipeline compatibility', () => {
    const result = ClientLayerConfigSchema.safeParse({
      type: 'solid',
      value: '#FF0000',
      opacity: 0,
      backdropBlur: false,
    });
    expect(result.success).toBe(true);
  });
});

describe('ClientWidgetStudioSchema — peek teaser timing (first contact 2026-12-02)', () => {
  it('accepts when the teaser appears and how long it stays, in milliseconds', () => {
    const result = safeParseClientWidgetStudio({ peekDelayMs: 20000, peekDurationMs: 8000 });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.peekDelayMs).toBe(20000);
      expect(result.data.peekDurationMs).toBe(8000);
    }
    expect(safeParseClientWidgetStudio({ peekDelayMs: 0, peekDurationMs: 0 }).success).toBe(true);
    expect(safeParseClientWidgetStudio({ peekDelayMs: null, peekDurationMs: null }).success).toBe(true);
  });
  it('rejects negative, over two minutes, or fractional values', () => {
    for (const bad of [-1, 120001, 1.5]) {
      expect(safeParseClientWidgetStudio({ peekDelayMs: bad }).success).toBe(false);
      expect(safeParseClientWidgetStudio({ peekDurationMs: bad }).success).toBe(false);
    }
  });
});

describe('ClientIntegrationsSchema: stored credentials', () => {
  it('parses encrypted secrets at rest and sanitised flags on the way out', async () => {
    const { ClientIntegrationsSchema } = await import('./client-config.schema');
    const { encryptSecret } = await import('@/lib/security/integration-secrets');
    const stored = ClientIntegrationsSchema.safeParse({
      'crm-sync': { enabled: true, crmApiKey: encryptSecret('pat-1') },
      'live-inventory': {
        inventoryProvider: 'WooCommerce',
        storeUrl: 'https://shop.example.co.za',
        wooConsumerKey: encryptSecret('ck'),
        wooConsumerSecret: encryptSecret('cs'),
      },
    });
    expect(stored.success).toBe(true);
    const sanitised = ClientIntegrationsSchema.safeParse({
      'live-inventory': { wooConsumerKey: { isConfigured: true }, wooConsumerSecret: { isConfigured: false } },
    });
    expect(sanitised.success).toBe(true);
  });
});
