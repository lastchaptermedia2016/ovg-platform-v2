import { Inter, Space_Grotesk } from 'next/font/google';

/**
 * The Night studio typefaces: Space Grotesk for headings, Inter for body text.
 * Both are open-licence (SIL OFL), so they are safe for commercial use on
 * every reseller's pages. Put themeFontClasses on the element that carries
 * .lc-theme; the classes set --font-lc-display-face and --font-lc-body-face.
 */
const display = Space_Grotesk({
  subsets: ['latin'],
  weight: ['500', '600', '700'],
  variable: '--font-lc-display-face',
  display: 'swap',
});

const body = Inter({
  subsets: ['latin'],
  variable: '--font-lc-body-face',
  display: 'swap',
});

export const themeFontClasses = `${display.variable} ${body.variable}`;
