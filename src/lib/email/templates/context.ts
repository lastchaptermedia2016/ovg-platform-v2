import type { EmailBrand } from './brand';
import type { EmailLocale } from './format';

/** What every template needs about who sends the email and who reads it. */
export interface EmailContext extends EmailLocale {
  brand: EmailBrand;
  /** The recipient's first name, when known. */
  recipientName?: string | null;
}
