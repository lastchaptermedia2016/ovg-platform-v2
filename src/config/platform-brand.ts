// ──────────────────────────────────────────────
// Platform brand: the business that owns and sells this platform.
//
// This is the one place the platform's own name, logo, colours and public
// entry points are set. The public homepage and its metadata read from here,
// so a logo swap, a rename or a colour change is a single edit.
//
// It is NOT reseller or tenant branding. Resellers and their clients keep
// their own branding in the database (resellers.branding_bag and the
// tenant widget config) and nothing here overrides it.
// ──────────────────────────────────────────────

/** One image file under /public, with its intrinsic pixel size. */
export interface BrandImage {
  /** Path under /public. */
  src: string;
  width: number;
  height: number;
}

/**
 * The platform's logo set. Every piece is drawn for the background it sits on,
 * so pages place it directly, with no plate or filter behind it. The files are
 * built from the master artwork (gold brain above the wordmark) and live in
 * public/brand.
 */
export interface PlatformLogo {
  alt: string;
  /** The gold brain on its own: square, see-through. Header, footer, sign-up. */
  mark: BrandImage;
  /** The brain above the wordmark, "Lastchapter" light and "AI" red, for dark backgrounds. */
  lockupOnDark: BrandImage;
  /** The same lockup with "Lastchapter" in black, for light backgrounds such as emails and documents. */
  lockupOnLight: BrandImage;
  icons: {
    /** Browser tab icons, smallest first. */
    tab: BrandImage[];
    /** Home-screen icon on a solid background (iOS fills see-through areas with black). */
    apple: BrandImage;
  };
  /** The link-preview card (Open Graph), 1200x630. */
  socialCard: BrandImage;
}

export interface PlatformBrand {
  /** The wordmark, split so the accent word can carry the accent colour. */
  wordmark: { lead: string; accent: string };
  /** One line on what the business sells, used in metadata and the hero. */
  tagline: string;
  description: string;
  logo: PlatformLogo;
  colors: {
    /** Near-black, for text on light surfaces. */
    ink: string;
    /** Red from the "AI" in the wordmark. */
    accent: string;
    /** White, for the wordmark's lead word on dark surfaces. */
    paper: string;
    /** Soft gold from the logo mark, for the glass panels' hairline (shown at low strength, see lib/branding/theme.ts). */
    border: string;
  };
  /** The picture behind the homepage and the self-serve pages' glass, from /public. */
  backdropImage: string;
  /** Public entry points. Routes, not absolute URLs, so a domain change needs no edit here. */
  routes: {
    signUp: string;
    clientLogin: string;
    resellerLogin: string;
  };
  /**
   * Where the terms of service and privacy policy live (a route or an https
   * URL). The documents themselves are in src/config/legal. Null hides the
   * link; the sign-up page then shows the agreement without links.
   */
  legal: {
    terms: string | null;
    privacy: string | null;
  };
  /**
   * How visitors reach the business about done-for-you work. Each channel is
   * optional; the page shows a button only for the channels that are set.
   */
  contact: {
    email: string | null;
    whatsapp: PhoneNumber | null;
  };
  /**
   * The built-in voice and chat assistant that works inside the consoles.
   * Its name is a person's name, not a brand, so it is safe to show and speak
   * on white-label surfaces where a reseller's customers must never see the
   * platform's own brand.
   */
  assistant: {
    name: string;
  };
}

export interface PhoneNumber {
  /** E.164 form, e.g. "+27760330046". */
  e164: string;
  /** How the number is shown to people, e.g. "+27 76 033 0046". */
  display: string;
}

export const PLATFORM_BRAND: PlatformBrand = {
  wordmark: { lead: 'Lastchapter', accent: 'AI' },
  tagline: 'A voice assistant that answers your customers, day and night.',
  description:
    'Lastchapter AI adds a voice and chat assistant to your website that knows your business, answers questions and hands over to you when a person is needed.',
  logo: {
    alt: 'Lastchapter AI',
    mark: { src: '/brand/lastchapter-ai-mark.png', width: 512, height: 512 },
    lockupOnDark: { src: '/brand/lastchapter-ai-logo-on-dark.png', width: 800, height: 687 },
    lockupOnLight: { src: '/brand/lastchapter-ai-logo-on-light.png', width: 800, height: 687 },
    icons: {
      tab: [
        { src: '/brand/lastchapter-ai-icon-32.png', width: 32, height: 32 },
        { src: '/brand/lastchapter-ai-icon-192.png', width: 192, height: 192 },
      ],
      apple: { src: '/brand/lastchapter-ai-apple-icon.png', width: 180, height: 180 },
    },
    socialCard: { src: '/brand/lastchapter-ai-social.png', width: 1200, height: 630 },
  },
  colors: {
    ink: '#121318',
    accent: '#e8032c',
    paper: '#ffffff',
    border: '#d4af37',
  },
  backdropImage: '/home-bg.jpg',
  routes: {
    signUp: '/sign-up',
    clientLogin: '/client-auth',
    resellerLogin: '/auth',
  },
  legal: {
    terms: '/terms',
    privacy: '/privacy',
  },
  contact: {
    email: 'lastchaptermedia2016@gmail.com',
    whatsapp: { e164: '+27760330046', display: '+27 76 033 0046' },
  },
  assistant: {
    name: 'Hannah',
  },
};

/** A mailto: link, with an optional subject line filled in. */
export function mailtoHref(email: string, subject?: string): string {
  return subject ? `mailto:${email}?subject=${encodeURIComponent(subject)}` : `mailto:${email}`;
}

/** A WhatsApp click-to-chat link (wa.me takes the number as digits only). */
export function whatsappHref(phone: PhoneNumber, text?: string): string {
  const digits = phone.e164.replace(/\D/g, '');
  return text ? `https://wa.me/${digits}?text=${encodeURIComponent(text)}` : `https://wa.me/${digits}`;
}

/** "Lastchapter AI": the full business name, built from the wordmark. */
export function brandName(brand: PlatformBrand = PLATFORM_BRAND): string {
  return `${brand.wordmark.lead} ${brand.wordmark.accent}`;
}

/**
 * The wordmark's two parts when a credited name is the platform's own (the
 * direct reseller's clients see "Powered by Lastchapter AI"), so the credit
 * can colour the accent word as the homepage does. Null for any other name,
 * so a reseller's own name is shown exactly as they set it.
 */
export function platformWordmarkParts(
  name: string,
  brand: PlatformBrand = PLATFORM_BRAND,
): PlatformBrand['wordmark'] | null {
  const normalise = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase();
  return normalise(name) === normalise(brandName(brand)) ? brand.wordmark : null;
}

/** The built-in assistant's name, e.g. "Hannah". */
export function assistantName(brand: PlatformBrand = PLATFORM_BRAND): string {
  return brand.assistant.name;
}

/** Every image file in the logo set, for checks that each one exists. */
export function platformLogoImages(brand: PlatformBrand = PLATFORM_BRAND): BrandImage[] {
  const { mark, lockupOnDark, lockupOnLight, icons, socialCard } = brand.logo;
  return [mark, lockupOnDark, lockupOnLight, ...icons.tab, icons.apple, socialCard];
}
