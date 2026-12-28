import { PLATFORM_BRAND, brandName } from '@/config/platform-brand';
import type { LegalBillingRules, LegalOwner } from './types';

/**
 * Who stands behind the terms and the privacy policy.
 *
 * The null fields are for the owner to fill in. Until they are, the legal
 * pages show "[to be added]" in their place and a draft notice at the top.
 */
export const LEGAL_OWNER: LegalOwner = {
  tradingName: brandName(),
  proprietorName: null,
  physicalAddress: null,
  email: PLATFORM_BRAND.contact.email,
  phone: PLATFORM_BRAND.contact.whatsapp?.display ?? null,
  informationOfficer: null,
  vatNumber: null,
};

/** The billing rules as seeded in the database (see LegalBillingRules). */
export const LEGAL_BILLING_RULES: LegalBillingRules = {
  graceDays: 7,
  suspendDays: 30,
  retentionDays: 90,
  packValidityDays: 365,
  checkoutCountries: ['ZA'],
};

/**
 * How long the assistant keeps its notes about a visitor after their last
 * visit. The privacy policy quotes it and the daily job
 * /api/cron/cleanup-memories deletes older notes with it, so both read this
 * one number.
 */
export const VISITOR_NOTE_RETENTION_DAYS = 365;

/**
 * The version of the terms and privacy policy a new account agrees to. It is
 * saved with the sign-up (user metadata terms_version), so change it whenever
 * the wording of either document changes in substance.
 */
export const LEGAL_VERSION = '2026-12-28';

/**
 * The date the documents take effect, shown on the pages. Null while they are
 * a draft; set it on the day they are published as final.
 */
export const LEGAL_EFFECTIVE_DATE: string | null = null;

/** The owner details that still need filling in, by label. */
export function missingOwnerDetails(owner: LegalOwner = LEGAL_OWNER): string[] {
  const required: Array<[string, string | null]> = [
    ['Owner’s full name', owner.proprietorName],
    ['Physical address for legal notices', owner.physicalAddress],
    ['Contact email', owner.email],
    ['Contact phone', owner.phone],
    ['Information officer', owner.informationOfficer],
  ];
  return required.filter(([, value]) => !value || !value.trim()).map(([label]) => label);
}

/** True while the documents are not ready to be relied on as final. */
export function isLegalDraft(owner: LegalOwner = LEGAL_OWNER, effectiveDate = LEGAL_EFFECTIVE_DATE): boolean {
  return effectiveDate === null || missingOwnerDetails(owner).length > 0;
}

/** A detail as it reads in the text: the value, or a visible gap. */
export function detail(value: string | null): string {
  return value && value.trim() ? value.trim() : '[to be added]';
}
