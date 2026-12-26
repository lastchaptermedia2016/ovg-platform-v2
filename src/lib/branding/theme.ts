/**
 * The Night studio theme: dark glass panels over a dark backdrop, with one
 * brand accent.
 *
 * The accent is the only colour that changes per brand. Direct customers get
 * the platform's (or the direct reseller's) accent; a reseller's customers get
 * that reseller's. Everything else (surfaces, glass, lines, text) is fixed in
 * globals.css under .lc-theme, so a page only sets the variables built here.
 *
 * Pure and dependency-free, so server pages and 'use client' layouts can both
 * call it.
 */

/** The dark glass surface the accent is read against. Matches --lc-glass-base in globals.css. */
export const THEME_SURFACE = '#16171e';

/** Shown while no brand is known, or when the brand has no colour: neutral, never another company's. */
export const NEUTRAL_ACCENT = '#e6e7eb';

/**
 * The id of an element inside a themed page that modals portal into, so they
 * keep the page's theme variables. Modals fall back to document.body.
 */
export const THEME_PORTAL_ID = 'lc-theme-portal';

/**
 * How strong the panel border colour shows: a soft, see-through hairline, so
 * the accent stays the one colour that says "press here".
 */
export const PANEL_BORDER_STRENGTH = 25;

/** WCAG AA for body text. */
const MIN_TEXT_CONTRAST = 4.5;

export type ThemeVariables = Record<'--lc-accent' | '--lc-on-accent' | '--lc-accent-text', string> &
  Partial<Record<'--lc-panel-border', string>>;

interface Rgb {
  r: number;
  g: number;
  b: number;
}

function parseHex(hex: string): Rgb | null {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return null;
  const value = parseInt(match[1], 16);
  return { r: (value >> 16) & 255, g: (value >> 8) & 255, b: value & 255 };
}

function toHex({ r, g, b }: Rgb): string {
  return `#${[r, g, b].map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')}`;
}

function relativeLuminance({ r, g, b }: Rgb): number {
  const channel = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** WCAG contrast ratio between two colours, from 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const ca = parseHex(a);
  const cb = parseHex(b);
  if (!ca || !cb) return 1;
  const la = relativeLuminance(ca);
  const lb = relativeLuminance(cb);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Black-ish or white text, whichever reads better on a filled accent button. */
export function textOnAccent(accent: string): '#ffffff' | '#121318' {
  return contrastRatio('#ffffff', accent) >= contrastRatio('#121318', accent) ? '#ffffff' : '#121318';
}

/**
 * The accent as it is used for text, links and thin borders on the dark glass.
 * A dark accent (navy, deep red) would be unreadable there, so it is mixed
 * toward white in small steps until it reaches AA contrast. The hue stays.
 */
export function accentForText(accent: string, surface: string = THEME_SURFACE): string {
  const base = parseHex(accent);
  if (!base) return NEUTRAL_ACCENT;
  for (let step = 0; step <= 20; step += 1) {
    const t = step / 20;
    const mixed = toHex({
      r: base.r + (255 - base.r) * t,
      g: base.g + (255 - base.g) * t,
      b: base.b + (255 - base.b) * t,
    });
    if (contrastRatio(mixed, surface) >= MIN_TEXT_CONTRAST) return mixed;
  }
  return '#ffffff';
}

/**
 * The CSS variables for one brand. Pass the brand's six-digit hex accent, or
 * null when the brand has none (the theme then stays neutral). Pass the
 * brand's panel border colour to tint the glass panels' hairline; without one
 * the panels keep the neutral white line.
 */
export function themeVariables(
  accent: string | null | undefined,
  panelBorder?: string | null,
): ThemeVariables {
  const fill = accent && parseHex(accent) ? toHex(parseHex(accent) as Rgb) : NEUTRAL_ACCENT;
  const border = panelBorder ? parseHex(panelBorder) : null;
  return {
    '--lc-accent': fill,
    '--lc-on-accent': textOnAccent(fill),
    '--lc-accent-text': accentForText(fill),
    ...(border
      ? { '--lc-panel-border': `color-mix(in srgb, ${toHex(border)} ${PANEL_BORDER_STRENGTH}%, transparent)` }
      : {}),
  };
}
