import { greeting, renderEmail, type RenderedEmail } from './render';
import { usageFigures, type UsageEmailData } from './usage';

/** Sent once per billing period when a metric passes 80% of its allowance. */
export function usage80Email(data: UsageEmailData): RenderedEmail {
  const { brand } = data;
  const f = usageFigures(data);
  return renderEmail(brand, {
    subject: `${brand.name}: you've used 80% of your ${f.unit}`,
    preheader: `${f.used} of ${f.included} ${f.unit} used. Your allowance resets on ${f.resetsOn}.`,
    heading: `You've used 80% of your ${f.unit}`,
    paragraphs: [
      greeting(data.recipientName),
      `Your ${data.planName} plan includes ${f.included} ${f.unit} each billing period, and you've used ${f.used} so far. Your allowance resets on ${f.resetsOn}.`,
      'If you expect to need more before then, you can upgrade your plan or add extra from your billing page.',
    ],
    action: { label: 'View usage and billing', url: data.billingUrl },
  });
}
