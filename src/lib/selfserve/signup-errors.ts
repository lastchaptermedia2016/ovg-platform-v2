import { classifyAuthError } from '@/lib/auth/auth-errors';

/**
 * Turns a Supabase Auth error from sign-up or sign-in into words a visitor can
 * act on. The sign-up hook (hook_before_user_created) refuses throwaway email
 * domains with 403 and a sixth sign-up an hour from one network with 429; its
 * own message is already written for people, so it is shown as is.
 */
export function authErrorMessage(error: unknown): string {
  const code = readString(error, 'code');
  const status = readNumber(error, 'status');

  if (code === 'captcha_failed') {
    return 'The security check did not pass. Please complete it again and retry.';
  }
  if (code === 'user_already_exists' || code === 'email_exists') {
    return 'An account with this email already exists. Sign in instead.';
  }
  if (code === 'weak_password') {
    return 'Choose a stronger password: at least 8 characters, mixing letters and numbers.';
  }
  if (code === 'over_email_send_rate_limit' || code === 'over_request_rate_limit') {
    return 'Too many attempts. Please wait a few minutes and try again.';
  }
  if (code === 'email_address_invalid') {
    return 'Enter a valid email address.';
  }
  if (status === 429) {
    return readString(error, 'message') ?? 'Too many attempts. Please try again later.';
  }

  return classifyAuthError(error).message;
}

function readString(value: unknown, key: string): string | null {
  if (typeof value !== 'object' || value === null) return null;
  const field = (value as Record<string, unknown>)[key];
  return typeof field === 'string' && field.length > 0 ? field : null;
}

function readNumber(value: unknown, key: string): number | null {
  if (typeof value !== 'object' || value === null) return null;
  const field = (value as Record<string, unknown>)[key];
  return typeof field === 'number' ? field : null;
}

/**
 * The sign-up hook's own refusals (hook_before_user_created). Kept word for
 * word in step with the migration, so the sign-up page can show them after a
 * refused Google sign-up without echoing arbitrary text from the address bar.
 */
export const SIGNUP_HOOK_MESSAGES: readonly string[] = [
  'Please sign up with a permanent email address.',
  'Too many sign-ups from your network. Please try again in an hour.',
];

const CALLBACK_FALLBACK = 'Sign-up did not go through. Please try again, or sign up with your email address.';

/** What to show for ?error= on the sign-up page: a known hook message, or a fixed line. */
export function callbackErrorMessage(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const known = SIGNUP_HOOK_MESSAGES.find((message) => raw.includes(message));
  return known ?? CALLBACK_FALLBACK;
}
