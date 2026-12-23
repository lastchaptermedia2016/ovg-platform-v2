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
  };
  /** Public entry points. Routes, not absolute URLs, so a domain change needs no edit here. */
  routes: {
    signUp: string;
    clientLogin: string;
    resellerLogin: string;
  };
  /**
   * Where visitors reach the business for done-for-you work. Null until a
   * business address exists; the page hides the contact button while null.
   */
  contactEmail: string | null;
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
  },
  routes: {
    signUp: '/sign-up',
    clientLogin: '/client-auth',
    resellerLogin: '/auth',
  },
  contactEmail: null,
};

/** "Lastchapter AI": the full business name, built from the wordmark. */
export function brandName(brand: PlatformBrand = PLATFORM_BRAND): string {
  return `${brand.wordmark.lead} ${brand.wordmark.accent}`;
}
