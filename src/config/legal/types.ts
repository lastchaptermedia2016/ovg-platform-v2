// ──────────────────────────────────────────────
// The shape of the platform's legal documents (terms of service and privacy
// policy). The documents are data so the pages, the sign-up record and the
// tests all read one source.
// ──────────────────────────────────────────────

/** One block of text inside a section. */
export type LegalBlock =
  | { kind: 'paragraph'; text: string }
  | { kind: 'list'; items: string[] };

export interface LegalSection {
  /** Anchor id, so a section can be linked to (e.g. /privacy#your-rights). */
  id: string;
  heading: string;
  blocks: LegalBlock[];
}

export type LegalDocumentSlug = 'terms' | 'privacy';

export interface LegalDocument {
  slug: LegalDocumentSlug;
  title: string;
  /** One or two plain sentences shown above the sections. */
  summary: string;
  sections: LegalSection[];
}

/**
 * The business behind the platform, as the law asks it to be named. Fields
 * left null are not decided yet: the pages show "[to be added]" in their
 * place and carry a draft notice until every one is filled in.
 */
export interface LegalOwner {
  /** The name the business trades under. */
  tradingName: string;
  /** The full name of the sole proprietor who owns the business. */
  proprietorName: string | null;
  /** The address where the business accepts legal notices (ECT Act s43). */
  physicalAddress: string | null;
  email: string | null;
  phone: string | null;
  /**
   * The information officer under POPIA. For a sole proprietorship this is
   * the proprietor, unless a deputy is designated.
   */
  informationOfficer: string | null;
  /** The VAT number once registered for VAT; null while not registered. */
  vatNumber: string | null;
}

/**
 * The billing rules the terms describe. They mirror the platform_settings and
 * billing_packs seeds in supabase/migrations/20261224220000_paystack_billing.sql,
 * and a test keeps the two in step.
 */
export interface LegalBillingRules {
  graceDays: number;
  suspendDays: number;
  retentionDays: number;
  packValidityDays: number;
  /** ISO country codes where paid plans can be bought. */
  checkoutCountries: string[];
}
