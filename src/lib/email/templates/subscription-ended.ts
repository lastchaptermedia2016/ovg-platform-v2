import type { EmailContext } from './context';
import { formatDate } from './format';
import { greeting, renderEmail, type RenderedEmail } from './render';

export interface SubscriptionEndedEmailData extends EmailContext {
  planName: string;
  /**
   * When the account's settings and history will be deleted, or null when no
   * deletion date applies. Comes from the data-retention policy, never a constant here.
   */
  dataRetainedUntil: string | Date | null;
  billingUrl: string;
}

export function subscriptionEndedEmail(data: SubscriptionEndedEmailData): RenderedEmail {
  const { brand } = data;
  const paragraphs = [
    greeting(data.recipientName),
    `Your ${data.planName} plan has ended, and your widget no longer loads on your website.`,
  ];
  if (data.dataRetainedUntil) {
    paragraphs.push(
      `We keep your settings and conversation history until ${formatDate(data.dataRetainedUntil, data)}. Choose a plan before then to pick up where you left off.`,
    );
  } else {
    paragraphs.push('Choose a plan whenever you are ready to switch your widget back on.');
  }

  return renderEmail(brand, {
    subject: `${brand.name}: your ${data.planName} plan has ended`,
    preheader: 'Your widget no longer loads on your website.',
    heading: 'Your plan has ended',
    paragraphs,
    action: { label: 'Choose a plan', url: data.billingUrl },
  });
}
