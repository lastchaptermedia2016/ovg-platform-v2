import { EmailConfigError } from './errors';
import { EMAIL_PROVIDERS, type EmailConfig, type EmailEnv, type EmailProvider } from './types';

const ADDRESS = '[^\\s@<>]+@[^\\s@<>]+\\.[^\\s@<>]+';
const BARE_ADDRESS_RE = new RegExp(`^${ADDRESS}$`);
const NAMED_ADDRESS_RE = new RegExp(`^[^<>]+\\s<${ADDRESS}>$`);

function isEmailProvider(value: string): value is EmailProvider {
  return (EMAIL_PROVIDERS as readonly string[]).includes(value);
}

/** True for "name@domain" and for "Display Name <name@domain>". */
export function isValidFromAddress(value: string): boolean {
  return BARE_ADDRESS_RE.test(value) || NAMED_ADDRESS_RE.test(value);
}

/**
 * Reads and validates the email settings. Called on every send, never at
 * import, so a missing variable surfaces as a clear error where mail is sent
 * rather than breaking every module that imports the email library.
 */
export function readEmailConfig(env: EmailEnv): EmailConfig {
  const provider = env.EMAIL_PROVIDER?.trim().toLowerCase() ?? '';
  const from = env.EMAIL_FROM?.trim() ?? '';
  const apiKey = env.EMAIL_API_KEY?.trim() ?? '';

  const missing = [
    provider ? null : 'EMAIL_PROVIDER',
    from ? null : 'EMAIL_FROM',
    apiKey ? null : 'EMAIL_API_KEY',
  ].filter((name): name is string => name !== null);

  if (missing.length > 0) {
    throw new EmailConfigError(
      `Email is not configured: set ${missing.join(', ')}. See docs/EMAIL.md.`,
    );
  }

  if (!isEmailProvider(provider)) {
    throw new EmailConfigError(
      `EMAIL_PROVIDER "${provider}" is not supported. Use one of: ${EMAIL_PROVIDERS.join(', ')}.`,
    );
  }

  if (!isValidFromAddress(from)) {
    throw new EmailConfigError(
      'EMAIL_FROM must be "name@your-domain" or "Display Name <name@your-domain>".',
    );
  }

  return { provider, from, apiKey };
}
