import { greeting, renderEmail, type RenderedEmail } from './render';
import { usageFigures, type UsageEmailData } from './usage';

/**
 * Sent once per billing period when a metric reaches its allowance. The copy
 * describes what the widget does at the cap: the lead form replaces the AI for
 * new conversations, and the microphone hides when voice minutes run out.
 */
export function usage100Email(data: UsageEmailData): RenderedEmail {
  const { brand } = data;
  const f = usageFigures(data);
  const atCap =
    data.metric === 'conversation'
      ? 'New visitors now see your widget’s contact form instead of the AI assistant, so you still collect their details. Conversations already under way can finish.'
      : 'The microphone button is now hidden on your widget, and text chat carries on as normal.';

  return renderEmail(brand, {
    subject: `${brand.name}: you've used all your ${f.unit} for this period`,
    preheader: `All ${f.included} ${f.unit} used. Your allowance resets on ${f.resetsOn}.`,
    heading: `You've used all your ${f.unit}`,
    paragraphs: [
      greeting(data.recipientName),
      `You've used all ${f.included} ${f.unit} in your ${data.planName} plan for this billing period.`,
      atCap,
      `Your allowance resets on ${f.resetsOn}. To keep going before then, upgrade your plan or add extra from your billing page.`,
    ],
    action: { label: 'View usage and billing', url: data.billingUrl },
  });
}
