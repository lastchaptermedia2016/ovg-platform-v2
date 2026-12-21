/**
 * Locale-aware formatting for email copy. The locale and time zone always come
 * from the caller (the recipient's account), never from the server's defaults.
 */

export interface EmailLocale {
  /** BCP 47 tag, e.g. "en-ZA". */
  locale: string;
  /** IANA zone, e.g. "Africa/Johannesburg". */
  timeZone: string;
}

/** Accepts an ISO 8601 string or a Date and fails loudly on anything else. */
export function toDate(value: string | Date): Date {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new RangeError(`Invalid date for email template: ${String(value)}`);
  }
  return date;
}

export function formatDate(value: string | Date, where: EmailLocale): string {
  return new Intl.DateTimeFormat(where.locale, {
    dateStyle: 'long',
    timeZone: where.timeZone,
  }).format(toDate(value));
}

export function formatCount(value: number, where: EmailLocale): string {
  return new Intl.NumberFormat(where.locale, { maximumFractionDigits: 0 }).format(value);
}

/**
 * Formats an amount held in the currency's minor unit (cents for ZAR and USD)
 * using the currency's own number of decimals, so 49900 ZAR reads R 499,00.
 */
export function formatMoney(amountMinor: number, currency: string, where: EmailLocale): string {
  if (!Number.isInteger(amountMinor)) {
    throw new RangeError(`amountMinor must be a whole number of minor units, got ${amountMinor}`);
  }
  const formatter = new Intl.NumberFormat(where.locale, { style: 'currency', currency });
  const digits = formatter.resolvedOptions().maximumFractionDigits ?? 2;
  return formatter.format(amountMinor / 10 ** digits);
}
