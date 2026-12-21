/**
 * Provider-neutral email contract for the app.
 *
 * Every caller depends on `EmailSender` only. Which provider actually delivers
 * the message is decided at send time from the environment (see config.ts),
 * so swapping providers never touches a call site.
 */

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  /**
   * Category labels for the provider's analytics, e.g. ["usage-80"].
   * ASCII letters, digits, underscores and dashes only, at most 256 characters.
   */
  tags?: string[];
  /**
   * Optional key that makes a retried send deliver at most once, e.g.
   * "usage-80:<account>:<period>". Providers that support it honour it for 24 hours.
   */
  idempotencyKey?: string;
}

export interface EmailSendResult {
  /** The provider's id for the accepted message. */
  id: string;
}

export interface EmailSender {
  send(message: EmailMessage): Promise<EmailSendResult>;
}

/** Providers the app can send through. Extend this union and the registry in index.ts together. */
export const EMAIL_PROVIDERS = ['resend'] as const;
export type EmailProvider = (typeof EMAIL_PROVIDERS)[number];

export interface EmailConfig {
  provider: EmailProvider;
  /** Sender, either "name@domain" or "Display Name <name@domain>". */
  from: string;
  apiKey: string;
}

/**
 * Environment the module reads: EMAIL_PROVIDER, EMAIL_FROM and EMAIL_API_KEY.
 * Typed like process.env so process.env can be passed as is.
 */
export interface EmailEnv {
  readonly [name: string]: string | undefined;
}

/** fetch as the providers use it; injectable for tests. */
export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;
