/**
 * Words for a failed create_account_with_widget call.
 *
 * The function raises with plain-language messages for what the customer can
 * fix (22023: a bad name, website or country; 42501: signed out or email not
 * confirmed), so those are shown as is. 55000 means the platform itself is not
 * set up for self-serve (no direct reseller); its message is for the operator,
 * so the customer sees a neutral line instead.
 */
export function onboardingErrorMessage(error: unknown): string {
  const code = readString(error, 'code');
  const message = readString(error, 'message');

  if ((code === '22023' || code === '42501') && message) return message;
  if (code === '55000') {
    return 'Sign-up is not open right now. Please try again later or contact us.';
  }
  return 'We could not set up your account. Please try again.';
}

function readString(value: unknown, key: string): string | null {
  if (typeof value !== 'object' || value === null) return null;
  const field = (value as Record<string, unknown>)[key];
  return typeof field === 'string' && field.length > 0 ? field : null;
}
