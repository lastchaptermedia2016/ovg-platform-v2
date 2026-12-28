import { describe, expect, it } from 'vitest';
import { LEGAL_VERSION } from '@/config/legal/owner';
import { WIDGET_PLANS } from '@/config/widget-plans';
import { authCallbackUrl, onboardingPath } from '../routes';
import {
  isCurrentTermsParam,
  needsTermsAgreement,
  TERMS_PARAM,
  termsAgreementData,
  termsAgreementFromMetadata,
} from '../terms-agreement';

describe('terms agreement in user metadata', () => {
  it('saves the time and the current version', () => {
    const now = new Date('2026-12-28T10:00:00.000Z');
    expect(termsAgreementData(now)).toEqual({
      terms_accepted_at: '2026-12-28T10:00:00.000Z',
      terms_version: LEGAL_VERSION,
    });
  });

  it('reads back what it saved', () => {
    const saved = termsAgreementData(new Date('2026-12-28T10:00:00.000Z'));
    expect(termsAgreementFromMetadata(saved)).toEqual({
      acceptedAt: '2026-12-28T10:00:00.000Z',
      version: LEGAL_VERSION,
    });
    expect(needsTermsAgreement(saved)).toBe(false);
  });

  it('counts an older sign-up that saved only the time', () => {
    expect(termsAgreementFromMetadata({ terms_accepted_at: '2026-12-20T08:00:00.000Z' })).toEqual({
      acceptedAt: '2026-12-20T08:00:00.000Z',
      version: null,
    });
  });

  it('asks again when nothing usable is saved', () => {
    expect(needsTermsAgreement(undefined)).toBe(true);
    expect(needsTermsAgreement(null)).toBe(true);
    expect(needsTermsAgreement({})).toBe(true);
    expect(needsTermsAgreement({ full_name: 'Google User' })).toBe(true);
    expect(needsTermsAgreement({ terms_accepted_at: 'yes' })).toBe(true);
    expect(needsTermsAgreement({ terms_accepted_at: 1 })).toBe(true);
  });

  it('takes only the current version from the callback', () => {
    expect(isCurrentTermsParam(LEGAL_VERSION)).toBe(true);
    expect(isCurrentTermsParam('2020-01-01')).toBe(false);
    expect(isCurrentTermsParam('')).toBe(false);
    expect(isCurrentTermsParam(null)).toBe(false);
  });
});

describe('auth callback URL', () => {
  const plan = WIDGET_PLANS[0].id;

  it('carries the ticked box for Google', () => {
    const url = new URL(authCallbackUrl('https://app.example', plan, { termsVersion: LEGAL_VERSION }));
    expect(url.searchParams.get('next')).toBe(onboardingPath(plan));
    expect(url.searchParams.get(TERMS_PARAM)).toBe(LEGAL_VERSION);
  });

  it('leaves it out otherwise', () => {
    const url = new URL(authCallbackUrl('https://app.example', null));
    expect(url.searchParams.get('next')).toBe('/onboarding');
    expect(url.searchParams.has(TERMS_PARAM)).toBe(false);
  });
});
