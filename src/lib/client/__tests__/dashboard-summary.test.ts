import { describe, expect, it } from 'vitest';
import {
  brandingIsSet,
  businessLogoUrl,
  periodStartOr,
  personaIsSet,
  setupIsComplete,
  setupSteps,
  voiceMinutesFromSeconds,
} from '@/lib/client/dashboard-summary';

describe('voiceMinutesFromSeconds', () => {
  it('rounds use up and allowances down', () => {
    expect(voiceMinutesFromSeconds({ used: 61, included: 6000, remaining: 5939 })).toEqual({
      used: 2,
      included: 100,
      remaining: 98,
    });
  });

  it('keeps an uncapped allowance uncapped', () => {
    expect(voiceMinutesFromSeconds({ used: 0, included: null, remaining: null })).toEqual({
      used: 0,
      included: null,
      remaining: null,
    });
  });
});

describe('periodStartOr', () => {
  it('uses the billing period when there is one', () => {
    expect(periodStartOr('2026-12-10T08:00:00.000Z', new Date('2026-12-26T10:00:00Z'))).toBe('2026-12-10T08:00:00.000Z');
  });

  it('falls back to the first of this month in UTC', () => {
    expect(periodStartOr(null, new Date('2026-12-26T10:00:00Z'))).toBe('2026-12-01T00:00:00.000Z');
  });
});

describe('personaIsSet', () => {
  it('is set by a persona name, prompt or style, or by ai_settings', () => {
    expect(personaIsSet({ aiPersona: { name: 'Thandi' } })).toBe(true);
    expect(personaIsSet({ aiPersona: { systemPrompt: 'Be kind' } })).toBe(true);
    expect(personaIsSet({ aiPersona: { conversationStyle: 'warm' } })).toBe(true);
    expect(personaIsSet({ ai_settings: { tone: 'warm' } })).toBe(true);
  });

  it('is not set by empty values or a missing config', () => {
    expect(personaIsSet({ aiPersona: { name: '  ', systemPrompt: '' } })).toBe(false);
    expect(personaIsSet({ ai_settings: {} })).toBe(false);
    expect(personaIsSet(null)).toBe(false);
    expect(personaIsSet('oops')).toBe(false);
  });
});

describe('brandingIsSet and businessLogoUrl', () => {
  it('counts a logo or a colour, not the name from sign-up', () => {
    expect(brandingIsSet({ branding: { brandName: 'Kaap Coffee' } })).toBe(false);
    expect(brandingIsSet({ branding: { primaryColor: '#112233' } })).toBe(true);
    expect(brandingIsSet({ branding: { logoUrl: 'https://cdn.example.com/k.png' } })).toBe(true);
    expect(brandingIsSet(null)).toBe(false);
  });

  it('reads the logo, trimmed, or null', () => {
    expect(businessLogoUrl({ branding: { logoUrl: ' https://cdn.example.com/k.png ' } })).toBe('https://cdn.example.com/k.png');
    expect(businessLogoUrl({ branding: { logoUrl: '' } })).toBeNull();
    expect(businessLogoUrl({ branding: { logoUrl: 42 } })).toBeNull();
    expect(businessLogoUrl(undefined)).toBeNull();
  });
});

describe('setupSteps', () => {
  const base = { billed: false, live: true, persona: false, branding: false, installed: false, testChat: false };

  it('lists the four steps in order for a managed client', () => {
    expect(setupSteps(base).map((step) => step.key)).toEqual(['persona', 'branding', 'install', 'test_chat']);
  });

  it('adds the plan step first only for a billed account that is not live', () => {
    expect(setupSteps({ ...base, billed: true, live: false })[0]).toEqual({ key: 'plan', done: false });
    expect(setupSteps({ ...base, billed: true, live: true }).some((step) => step.key === 'plan')).toBe(false);
  });

  it('is complete once every step is done', () => {
    expect(setupIsComplete(setupSteps(base))).toBe(false);
    expect(
      setupIsComplete(setupSteps({ ...base, persona: true, branding: true, installed: true, testChat: true })),
    ).toBe(true);
  });
});
