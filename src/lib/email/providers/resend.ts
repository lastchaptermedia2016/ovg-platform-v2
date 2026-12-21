import { EmailSendError } from '../errors';
import { assertValidTags } from '../tags';
import type { EmailConfig, EmailMessage, EmailSendResult, EmailSender, FetchLike } from '../types';

/** https://resend.com/docs/api-reference/emails/send-email */
export const RESEND_SEND_URL = 'https://api.resend.com/emails';
const PROVIDER = 'resend';

interface ResendSendBody {
  from: string;
  to: string[];
  subject: string;
  html: string;
  text: string;
  tags?: { name: string; value: string }[];
}

function readString(source: unknown, key: string): string | null {
  if (typeof source !== 'object' || source === null || !(key in source)) return null;
  const value: unknown = (source as Record<string, unknown>)[key];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

export function createResendSender(
  config: Pick<EmailConfig, 'from' | 'apiKey'>,
  fetchImpl: FetchLike,
): EmailSender {
  return {
    async send(message: EmailMessage): Promise<EmailSendResult> {
      const tags = message.tags ?? [];
      assertValidTags(PROVIDER, tags);

      const body: ResendSendBody = {
        from: config.from,
        to: [message.to],
        subject: message.subject,
        html: message.html,
        text: message.text,
      };
      // Resend tags are name/value pairs; a category label is sent as name=<tag>, value=true.
      if (tags.length > 0) body.tags = tags.map((name) => ({ name, value: 'true' }));

      const headers: Record<string, string> = {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
      };
      if (message.idempotencyKey) headers['Idempotency-Key'] = message.idempotencyKey;

      let response: Response;
      try {
        response = await fetchImpl(RESEND_SEND_URL, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
        });
      } catch (cause) {
        throw new EmailSendError('Could not reach Resend to send the email.', {
          provider: PROVIDER,
          status: null,
          providerCode: null,
          cause,
        });
      }

      const payload = await readJson(response);

      if (!response.ok) {
        const detail = readString(payload, 'message') ?? response.statusText ?? 'unknown error';
        throw new EmailSendError(`Resend rejected the email (${response.status}): ${detail}`, {
          provider: PROVIDER,
          status: response.status,
          providerCode: readString(payload, 'name'),
        });
      }

      const id = readString(payload, 'id');
      if (!id) {
        throw new EmailSendError('Resend accepted the request but returned no message id.', {
          provider: PROVIDER,
          status: response.status,
          providerCode: null,
        });
      }
      return { id };
    },
  };
}
