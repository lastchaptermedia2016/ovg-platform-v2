import type { EmailContext } from './context';
import { greeting, renderEmail, type RenderedEmail } from './render';

export interface WelcomeEmailData extends EmailContext {
  /** Where the new customer tries the widget in preview. */
  consoleUrl: string;
}

/** Sent once the account and its first widget exist. The widget is in preview until the first payment. */
export function welcomeEmail(data: WelcomeEmailData): RenderedEmail {
  const { brand } = data;
  return renderEmail(brand, {
    subject: `Welcome to ${brand.name}`,
    preheader: 'Your widget is ready to try in your console.',
    heading: 'Your widget is ready to try',
    paragraphs: [
      greeting(data.recipientName),
      `Your ${brand.name} account is set up, and your first widget is waiting in your console.`,
      'You can test it there in preview straight away. When you are ready to put it on your website, choose a plan from your console.',
    ],
    action: { label: 'Open your console', url: data.consoleUrl },
  });
}
