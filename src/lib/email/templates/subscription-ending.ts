import type { EmailContext } from './context';
import { formatDate } from './format';
import { greeting, renderEmail, type RenderedEmail } from './render';

/**
 * cancelled: the customer chose to cancel at the end of the period.
 * payment_overdue: payment is still outstanding and the grace period is running out.
 */
export type SubscriptionEndingReason = 'cancelled' | 'payment_overdue';

export interface SubscriptionEndingEmailData extends EmailContext {
  planName: string;
  reason: SubscriptionEndingReason;
  /** When the widget stops loading on the customer's site. */
  endsAt: string | Date;
  billingUrl: string;
}

export function subscriptionEndingEmail(data: SubscriptionEndingEmailData): RenderedEmail {
  const { brand } = data;
  const endsOn = formatDate(data.endsAt, data);

  if (data.reason === 'cancelled') {
    return renderEmail(brand, {
      subject: `${brand.name}: your ${data.planName} plan ends on ${endsOn}`,
      preheader: `Your widget keeps working until ${endsOn}.`,
      heading: `Your plan ends on ${endsOn}`,
      paragraphs: [
        greeting(data.recipientName),
        `You've cancelled your ${data.planName} plan. Your widget keeps working until ${endsOn}, and after that it stops loading on your website.`,
        'If you change your mind, you can keep your plan from your billing page before then.',
      ],
      action: { label: 'Keep my plan', url: data.billingUrl },
    });
  }

  return renderEmail(brand, {
    subject: `${brand.name}: your widget will be paused on ${endsOn}`,
    preheader: `Your payment is still outstanding. Your widget stays live until ${endsOn}.`,
    heading: `Your widget will be paused on ${endsOn}`,
    paragraphs: [
      greeting(data.recipientName),
      `The payment for your ${data.planName} plan is still outstanding. Your widget stays live until ${endsOn}, and then it will be paused.`,
      'Update your card before then to keep it running.',
    ],
    action: { label: 'Update your card', url: data.billingUrl },
  });
}
