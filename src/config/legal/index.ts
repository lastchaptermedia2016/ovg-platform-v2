import { privacyPolicy } from './privacy';
import { termsOfService } from './terms';
import type { LegalDocument, LegalDocumentSlug } from './types';

export {
  LEGAL_BILLING_RULES,
  LEGAL_EFFECTIVE_DATE,
  LEGAL_OWNER,
  LEGAL_VERSION,
  VISITOR_NOTE_RETENTION_DAYS,
  detail,
  isLegalDraft,
  missingOwnerDetails,
} from './owner';
export { privacyPolicy } from './privacy';
export { termsOfService } from './terms';
export type * from './types';

/** The public route of each legal document. */
export const LEGAL_ROUTES: Record<LegalDocumentSlug, string> = {
  terms: '/terms',
  privacy: '/privacy',
};

/** The document behind a route, built from the current owner details. */
export function legalDocument(slug: LegalDocumentSlug): LegalDocument {
  return slug === 'terms' ? termsOfService() : privacyPolicy();
}
