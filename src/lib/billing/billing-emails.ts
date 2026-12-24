import { z } from 'zod';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { getEmailSender, type EmailSender } from '@/lib/email';
import {
  paymentFailedEmail,
  paymentSucceededEmail,
  subscriptionEndedEmail,
  subscriptionEndingEmail,
  type RenderedEmail,
} from '@/lib/email/templates';
import { CONSOLE_PATH, accountBrand, accountEmailLocale, ownerAddress, readAccount } from './usage-alerts';

/**
 * Billing emails. The database queues each one (billing_emails) in the same
 * transaction as the change it reports, so none is lost; this sends what is
 * queued. An email that cannot be sent (no email provider set up yet, or the
 * provider refuses it) stays queued and is tried again on the next run.
 */

const Iso = z.string().min(1);

const SucceededSchema = z.object({
  planName: z.string().nullable(),
  amountMinor: z.number().int(),
  currency: z.string(),
  paidUntil: Iso.nullable(),
});
const FailedSchema = z.object({
  planName: z.string().nullable(),
  amountMinor: z.number().int(),
  currency: z.string(),
  nextRetryAt: Iso.nullable(),
  liveUntil: Iso.nullable(),
});
const EndingSchema = z.object({
  planName: z.string().nullable(),
  reason: z.enum(['cancelled', 'payment_overdue']),
  endsAt: Iso,
});
const EndedSchema = z.object({
  planName: z.string().nullable(),
  dataRetainedUntil: Iso.nullable(),
});

const QueuedSchema = z.object({
  id: z.string(),
  account_id: z.string(),
  kind: z.enum(['payment_succeeded', 'payment_failed', 'subscription_ending', 'subscription_ended']),
  dedupe_key: z.string(),
  data: z.unknown(),
  attempts: z.number().int(),
});

type Queued = z.infer<typeof QueuedSchema>;

async function render(email: Queued, appOrigin: string): Promise<{ to: string; rendered: RenderedEmail }> {
  const [account, brand] = await Promise.all([readAccount(email.account_id), accountBrand(email.account_id)]);
  const context = { ...accountEmailLocale(account.country_code), brand, recipientName: null };
  const billingUrl = new URL(CONSOLE_PATH, appOrigin).toString();

  let rendered: RenderedEmail;
  switch (email.kind) {
    case 'payment_succeeded': {
      const d = SucceededSchema.parse(email.data);
      rendered = paymentSucceededEmail({
        ...context,
        planName: d.planName ?? 'current',
        amountMinor: d.amountMinor,
        currency: d.currency,
        paidUntil: d.paidUntil ?? new Date().toISOString(),
        billingUrl,
      });
      break;
    }
    case 'payment_failed': {
      const d = FailedSchema.parse(email.data);
      rendered = paymentFailedEmail({
        ...context,
        planName: d.planName ?? 'current',
        amountMinor: d.amountMinor,
        currency: d.currency,
        updatePaymentUrl: billingUrl,
        nextRetryAt: d.nextRetryAt,
        liveUntil: d.liveUntil,
      });
      break;
    }
    case 'subscription_ending': {
      const d = EndingSchema.parse(email.data);
      rendered = subscriptionEndingEmail({
        ...context,
        planName: d.planName ?? 'current',
        reason: d.reason,
        endsAt: d.endsAt,
        billingUrl,
      });
      break;
    }
    case 'subscription_ended': {
      const d = EndedSchema.parse(email.data);
      rendered = subscriptionEndedEmail({
        ...context,
        planName: d.planName ?? 'current',
        dataRetainedUntil: d.dataRetainedUntil,
        billingUrl,
      });
      break;
    }
  }
  return { to: await ownerAddress(account), rendered };
}

/** Sends queued billing emails. Returns how many were sent and how many wait. */
export async function sendQueuedBillingEmails(
  appOrigin: string,
  sender: EmailSender = getEmailSender(),
  limit = 100,
): Promise<{ sent: number; waiting: number }> {
  const { data, error } = await supabaseAdmin
    .from('billing_emails')
    .select('id, account_id, kind, dedupe_key, data, attempts')
    .eq('status', 'pending')
    .order('created_at', { ascending: true })
    .limit(limit);
  if (error) throw new Error(`queued billing emails could not be read: ${error.message}`);

  let sent = 0;
  let waiting = 0;
  for (const row of z.array(QueuedSchema).parse(data ?? [])) {
    try {
      const { to, rendered } = await render(row, appOrigin);
      await sender.send({
        to,
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
        tags: [row.kind.replace('_', '-')],
        idempotencyKey: row.dedupe_key,
      });
      await supabaseAdmin
        .from('billing_emails')
        .update({ status: 'sent', sent_at: new Date().toISOString(), attempts: row.attempts + 1, last_error: null })
        .eq('id', row.id);
      sent += 1;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await supabaseAdmin
        .from('billing_emails')
        .update({ attempts: row.attempts + 1, last_error: message.slice(0, 1000) })
        .eq('id', row.id);
      waiting += 1;
    }
  }
  return { sent, waiting };
}
