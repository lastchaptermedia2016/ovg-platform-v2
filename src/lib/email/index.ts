export type {
  EmailConfig,
  EmailEnv,
  EmailMessage,
  EmailProvider,
  EmailSendResult,
  EmailSender,
  FetchLike,
} from './types';
export { EMAIL_PROVIDERS } from './types';
export { EmailConfigError, EmailSendError } from './errors';
export { readEmailConfig, isValidFromAddress } from './config';
export { getEmailSender, type EmailSenderOptions } from './sender';
export * from './templates';
