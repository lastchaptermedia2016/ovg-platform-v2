import type { EmailContext } from './context';
import { formatDate, formatMoney } from './format';
import { greeting, renderEmail, type RenderedEmail } from './render';

export interface PaymentFailedEmailData extends EmailContext {
  planName: string;
  amountMinor: number;
  currency: string;
  /** Where the customer updates their card (for Paystack, its card-update link). */
  updatePaymentUrl: string;
  /** When the next automatic retry runs, or null when no more retries are scheduled. */
  nextRetryAt: string | Date | null;
  /** The last day the widget stays live without payment, or null if not yet set. */
  liveUntil: string | Date | null;
}

export function paymentFailedEmail(data: PaymentFailedEmailData): RenderedEmail {
  const { brand } = data;
  const amount = formatMoney(data.amountMinor, data.currency, data);
  const paragraphs = [
    greeting(data.recipientName),
    `We tried to charge ${amount} for your ${data.planName} plan, but the payment didn't go through.`,
  ];
  if (data.nextRetryAt) {
    paragraphs.push(`We'll try again on ${formatDate(data.nextRetryAt, data)}. Updating your card now avoids another failed attempt.`);
  } else {
    paragraphs.push('Please update your card so we can take the payment.');
  }
  if (data.liveUntil) {
    paragraphs.push(
      `Your widget stays live until ${formatDate(data.liveUntil, data)}. If the payment hasn't gone through by then, it will be paused.`,
    );
  }

  return renderEmail(brand, {
    subject: `${brand.name}: we couldn't take your payment`,
    preheader: `Your ${amount} payment for the ${data.planName} plan didn't go through.`,
    heading: "We couldn't take your payment",
    paragraphs,
    action: { label: 'Update your card', url: data.updatePaymentUrl },
  });
}
