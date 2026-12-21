import { readEmailConfig } from './config';
import { createResendSender } from './providers/resend';
import type {
  EmailConfig,
  EmailEnv,
  EmailMessage,
  EmailProvider,
  EmailSendResult,
  EmailSender,
  FetchLike,
} from './types';

const PROVIDER_FACTORIES: Record<EmailProvider, (config: EmailConfig, fetchImpl: FetchLike) => EmailSender> = {
  resend: createResendSender,
};

export interface EmailSenderOptions {
  /** Defaults to process.env, read on each send. */
  env?: EmailEnv;
  /** Defaults to the global fetch. */
  fetch?: FetchLike;
}

/**
 * Returns the app's email sender. Creating it never throws; configuration is
 * read and checked on each send(), which throws EmailConfigError when it is
 * missing or invalid and EmailSendError when the provider refuses the message.
 */
export function getEmailSender(options: EmailSenderOptions = {}): EmailSender {
  return {
    async send(message: EmailMessage): Promise<EmailSendResult> {
      const config = readEmailConfig(options.env ?? process.env);
      const fetchImpl: FetchLike = options.fetch ?? ((input, init) => fetch(input, init));
      return PROVIDER_FACTORIES[config.provider](config, fetchImpl).send(message);
    },
  };
}
