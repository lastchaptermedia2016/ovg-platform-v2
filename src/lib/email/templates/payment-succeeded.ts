import type { EmailContext } from './context';
import { formatDate, formatMoney } from './format';
import { greeting, renderEmail, type RenderedEmail } from './render';

export interface PaymentSucceededEmailData extends EmailContext {
  planName: string;
  /** Amount charged, in the currency's minor unit (e.g. cents). */
  amountMinor: number;
  /** ISO 4217 code, e.g. "ZAR". */
  currency: string;
  /** The end of the period this payment covers. */
  paidUntil: string | Date;
  billingUrl: string;
}

export function paymentSucceededEmail(data: PaymentSucceededEmailData): RenderedEmail {
  const { brand } = data;
  const amount = formatMoney(data.amountMinor, data.currency, data);
  const paidUntil = formatDate(data.paidUntil, data);
  return renderEmail(brand, {
    subject: `${brand.name}: payment received for your ${data.planName} plan`,
    preheader: `We received ${amount}. Your plan is paid up until ${paidUntil}.`,
    heading: 'Payment received',
    paragraphs: [
      greeting(data.recipientName),
      `We received your payment of ${amount} for the ${data.planName} plan. Your plan is paid up until ${paidUntil}.`,
      'Thank you for being a customer.',
    ],
    action: { label: 'Open billing', url: data.billingUrl },
  });
}
