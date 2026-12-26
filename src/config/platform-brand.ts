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

/**
 * How the logo artwork is drawn, so the page can place it legibly on any
 * background without editing the file itself:
 * - `light`: dark artwork on its own light background (shown on a light plate)
 * - `dark`: light artwork meant for dark backgrounds
 * - `transparent`: artwork with a transparent background that reads on dark
 */
export type LogoArtwork = 'light' | 'dark' | 'transparent';

export interface PlatformLogo {
  /** Path under /public. */
  src: string;
  /** Intrinsic pixel size of the file. */
  width: number;
  height: number;
  alt: string;
  artwork: LogoArtwork;
}

export interface PlatformBrand {
  /** The wordmark, split so the accent word can carry the accent colour. */
  wordmark: { lead: string; accent: string };
  /** One line on what the business sells, used in metadata and the hero. */
  tagline: string;
  description: string;
  logo: PlatformLogo;
  colors: {
    /** Near-black from the logo strokes. */
    ink: string;
    /** Red from the logo nodes and the "AI" in the wordmark. */
    accent: string;
    /** White from the logo background. */
    paper: string;
    /** Soft gold for the glass panels' hairline (shown at low strength, see lib/branding/theme.ts). */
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
   * URL). Null until they are published; the sign-up page then shows the
   * agreement without links.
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
    src: '/brand/lastchapter-ai-logo.png',
    width: 1024,
    height: 1024,
    alt: 'Lastchapter AI',
    artwork: 'light',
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
    terms: null,
    privacy: null,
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
