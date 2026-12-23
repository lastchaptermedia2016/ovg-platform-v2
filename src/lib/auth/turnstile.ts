// ──────────────────────────────────────────────
// Cloudflare Turnstile: the bot check on every password form.
//
// Supabase Auth's CAPTCHA protection is project-wide: once it is on, sign-up,
// password sign-in and password reset all need a Turnstile token passed as
// options.captchaToken. Google sign-in does not.
//
// The site key is public and comes from NEXT_PUBLIC_TURNSTILE_SITE_KEY. When it
// is not set (local work without keys), forms render no check and submit
// without a token, which only works while CAPTCHA protection is off in
// Supabase. Turn both on together: the key in Vercel, then CAPTCHA in Supabase.
// See docs/SELF_SERVE_SIGNUP.md.
// ──────────────────────────────────────────────

/** Loaded once per page, rendered explicitly so React decides where the check sits. */
export const TURNSTILE_SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

/** The public Turnstile site key, or null when this build has none. */
export function turnstileSiteKey(): string | null {
  // Referenced literally so Next.js inlines it into the browser bundle.
  const value = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim();
  return value ? value : null;
}
