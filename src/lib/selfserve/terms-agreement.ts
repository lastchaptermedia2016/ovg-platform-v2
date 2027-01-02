import { LEGAL_VERSION } from '@/config/legal/owner';

/**
 * How a self-serve customer's agreement to the terms of service and privacy
 * policy is recorded: two keys in their Supabase user metadata, written when
 * they tick the box. An email sign-up writes them with the account; a Google
 * sign-up writes them in the auth callback (the box was ticked before Google
 * opened); anyone still without them ticks the box again on onboarding.
 */
export const TERMS_AGREEMENT_KEYS = {
  acceptedAt: 'terms_accepted_at',
  version: 'terms_version',
} as const;

/** The query parameter that carries the ticked box through the auth callback. */
export const TERMS_PARAM = 'terms';

export interface TermsAgreement {
  acceptedAt: string;
  version: string | null;
}

/** The agreement saved in a user's metadata, or null when there is none. */
export function termsAgreementFromMetadata(metadata: unknown): TermsAgreement | null {
  if (!metadata || typeof metadata !== 'object') return null;
  const record = metadata as Record<string, unknown>;
  const acceptedAt = record[TERMS_AGREEMENT_KEYS.acceptedAt];
  if (typeof acceptedAt !== 'string' || Number.isNaN(Date.parse(acceptedAt))) return null;
  const version = record[TERMS_AGREEMENT_KEYS.version];
  return { acceptedAt, version: typeof version === 'string' && version ? version : null };
}

/** True when the user has no recorded agreement yet. */
export function needsTermsAgreement(metadata: unknown): boolean {
  return termsAgreementFromMetadata(metadata) === null;
}

/** The metadata to save when the user agrees now, to the current documents. */
export function termsAgreementData(now: Date = new Date()): Record<string, string> {
  return {
    [TERMS_AGREEMENT_KEYS.acceptedAt]: now.toISOString(),
    [TERMS_AGREEMENT_KEYS.version]: LEGAL_VERSION,
  };
}

/**
 * True when the callback's terms parameter names the current documents.
 * Any other value (an old link, a typo) records nothing, and onboarding asks.
 */
export function isCurrentTermsParam(value: string | null | undefined): boolean {
  return value === LEGAL_VERSION;
}
