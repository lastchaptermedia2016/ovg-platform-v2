// ISO 3166-1 alpha-2 country codes. Names come from the browser or server's
// Intl.DisplayNames in the visitor's language, so no names are kept here.
// The billing currency follows the country (ZAR for ZA, USD elsewhere) and is
// set by the database, not here.

export const COUNTRY_CODES: readonly string[] = [
  'AD', 'AE', 'AF', 'AG', 'AI', 'AL', 'AM', 'AO', 'AQ', 'AR', 'AS', 'AT', 'AU', 'AW', 'AX', 'AZ',
  'BA', 'BB', 'BD', 'BE', 'BF', 'BG', 'BH', 'BI', 'BJ', 'BL', 'BM', 'BN', 'BO', 'BQ', 'BR', 'BS',
  'BT', 'BV', 'BW', 'BY', 'BZ', 'CA', 'CC', 'CD', 'CF', 'CG', 'CH', 'CI', 'CK', 'CL', 'CM', 'CN',
  'CO', 'CR', 'CU', 'CV', 'CW', 'CX', 'CY', 'CZ', 'DE', 'DJ', 'DK', 'DM', 'DO', 'DZ', 'EC', 'EE',
  'EG', 'EH', 'ER', 'ES', 'ET', 'FI', 'FJ', 'FK', 'FM', 'FO', 'FR', 'GA', 'GB', 'GD', 'GE', 'GF',
  'GG', 'GH', 'GI', 'GL', 'GM', 'GN', 'GP', 'GQ', 'GR', 'GS', 'GT', 'GU', 'GW', 'GY', 'HK', 'HM',
  'HN', 'HR', 'HT', 'HU', 'ID', 'IE', 'IL', 'IM', 'IN', 'IO', 'IQ', 'IR', 'IS', 'IT', 'JE', 'JM',
  'JO', 'JP', 'KE', 'KG', 'KH', 'KI', 'KM', 'KN', 'KP', 'KR', 'KW', 'KY', 'KZ', 'LA', 'LB', 'LC',
  'LI', 'LK', 'LR', 'LS', 'LT', 'LU', 'LV', 'LY', 'MA', 'MC', 'MD', 'ME', 'MF', 'MG', 'MH', 'MK',
  'ML', 'MM', 'MN', 'MO', 'MP', 'MQ', 'MR', 'MS', 'MT', 'MU', 'MV', 'MW', 'MX', 'MY', 'MZ', 'NA',
  'NC', 'NE', 'NF', 'NG', 'NI', 'NL', 'NO', 'NP', 'NR', 'NU', 'NZ', 'OM', 'PA', 'PE', 'PF', 'PG',
  'PH', 'PK', 'PL', 'PM', 'PN', 'PR', 'PS', 'PT', 'PW', 'PY', 'QA', 'RE', 'RO', 'RS', 'RU', 'RW',
  'SA', 'SB', 'SC', 'SD', 'SE', 'SG', 'SH', 'SI', 'SJ', 'SK', 'SL', 'SM', 'SN', 'SO', 'SR', 'SS',
  'ST', 'SV', 'SX', 'SY', 'SZ', 'TC', 'TD', 'TF', 'TG', 'TH', 'TJ', 'TK', 'TL', 'TM', 'TN', 'TO',
  'TR', 'TT', 'TV', 'TW', 'TZ', 'UA', 'UG', 'UM', 'US', 'UY', 'UZ', 'VA', 'VC', 'VE', 'VG', 'VI',
  'VN', 'VU', 'WF', 'WS', 'YE', 'YT', 'ZA', 'ZM', 'ZW',
];

const COUNTRY_CODE_SET: ReadonlySet<string> = new Set(COUNTRY_CODES);

export interface CountryOption {
  code: string;
  name: string;
}

/** True for a two-letter ISO country code on the list (case-insensitive). */
export function isCountryCode(value: string): boolean {
  return COUNTRY_CODE_SET.has(value.trim().toUpperCase());
}

/** Every country with its name in the given locale, sorted by name. */
export function countryOptions(locale: string): CountryOption[] {
  let names: Intl.DisplayNames | null = null;
  try {
    names = new Intl.DisplayNames([locale, 'en'], { type: 'region' });
  } catch {
    names = null;
  }
  const collator = new Intl.Collator(locale);
  return COUNTRY_CODES.map((code) => ({ code, name: names?.of(code) ?? code })).sort((a, b) =>
    collator.compare(a.name, b.name),
  );
}

/**
 * The country the onboarding form preselects; the visitor always confirms it.
 *
 * 1. The country of the visitor's connection, as the host reports it
 *    (Vercel's x-vercel-ip-country header).
 * 2. Otherwise the platform's home market: the first country card checkout is
 *    open in (platform_settings.billing_checkout_countries).
 * 3. Otherwise nothing, and the visitor must choose.
 *
 * The browser's language is not used: most browsers send "en-US" wherever
 * they are, which put South African customers on United States and USD
 * prices with checkout closed.
 */
export function defaultSignupCountry(input: {
  ipCountry: string | null | undefined;
  checkoutCountries: readonly string[];
}): string {
  const fromIp = normalizeCountry(input.ipCountry);
  if (fromIp) return fromIp;
  for (const code of input.checkoutCountries) {
    const home = normalizeCountry(code);
    if (home) return home;
  }
  return '';
}

/** A listed two-letter code in upper case, or null. */
export function normalizeCountry(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const code = value.trim().toUpperCase();
  return COUNTRY_CODE_SET.has(code) ? code : null;
}

/** The line under the country list: what the country decides. */
export function countryHint(checkoutCountryNames: string[]): string {
  if (checkoutCountryNames.length === 0) return 'This sets the currency your plan is billed in.';
  const where = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' }).format(checkoutCountryNames);
  return `This sets the currency your plan is billed in. Card payments are open in ${where} for now.`;
}
