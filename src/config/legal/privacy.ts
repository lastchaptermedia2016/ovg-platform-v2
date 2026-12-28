import { LEGAL_BILLING_RULES, LEGAL_OWNER, VISITOR_NOTE_RETENTION_DAYS, detail } from './owner';
import type { LegalBillingRules, LegalDocument, LegalOwner } from './types';

/**
 * The privacy policy, written for the Protection of Personal Information Act
 * (POPIA). It covers the platform's own clients (where the platform is the
 * responsible party) and the visitors who talk to a client's assistant (where
 * the client is the responsible party and the platform its operator).
 *
 * Every provider and every kind of information named here must match what the
 * code actually uses and stores. Update this file in the same change as any
 * new provider, new stored field or new retention rule.
 */
export function privacyPolicy(
  owner: LegalOwner = LEGAL_OWNER,
  rules: LegalBillingRules = LEGAL_BILLING_RULES,
): LegalDocument {
  const name = owner.tradingName;

  return {
    slug: 'privacy',
    title: 'Privacy policy',
    summary:
      `This policy explains what personal information ${name} collects, why, who helps us process it, how long we keep it and the rights you have under the Protection of Personal Information Act (POPIA).`,
    sections: [
      {
        id: 'who-we-are',
        heading: '1. Who we are',
        blocks: [
          {
            kind: 'paragraph',
            text:
              `${name} is a sole proprietorship in South Africa owned by ${detail(owner.proprietorName)}. For the information of our own clients and of people who visit our website, we are the responsible party under POPIA.`,
          },
          {
            kind: 'list',
            items: [
              `Information officer: ${detail(owner.informationOfficer)}`,
              `Email: ${detail(owner.email)}`,
              `Phone and WhatsApp: ${detail(owner.phone)}`,
              `Address: ${detail(owner.physicalAddress)}`,
            ],
          },
        ],
      },
      {
        id: 'clients-information',
        heading: '2. What we collect from our clients',
        blocks: [
          {
            kind: 'list',
            items: [
              'Account details: your name, email address and password (stored only in scrambled form by our sign-in provider). If you sign in with Google, we receive the name and email address on your Google account.',
              'Your agreement: when you agreed to our terms and this policy, and which version you agreed to.',
              'Business details: your business name, website, country, logo and branding, the information you give your assistant and its settings.',
              'Billing details: your plan, your payments and refunds, and the type, last four digits and expiry date of your saved card. Your full card number stays with our payment provider, Paystack.',
              'Usage: how many conversations and voice minutes your assistant uses, and a record of actions taken in your console, so we can apply your plan and help when something goes wrong.',
              'Technical details: your IP address and browser details, which we use to keep the service secure, for example to stop automated sign-ups and limit repeated requests.',
              'Messages you send us, by email, WhatsApp or in the console.',
            ],
          },
        ],
      },
      {
        id: 'visitors-information',
        heading: '3. Information about people who talk to a client’s assistant',
        blocks: [
          {
            kind: 'paragraph',
            text:
              'When someone talks to the assistant on one of our clients’ websites, that business is the responsible party for their information, and we process it on the business’s behalf as its operator. We use it only to run the assistant for that business. The information is:',
          },
          {
            kind: 'list',
            items: [
              'the messages the visitor types or speaks to the assistant;',
              'the contact details and request details the visitor chooses to give, such as their name, email address, phone number or a booking or quote request;',
              'short notes the assistant keeps about a visitor who has given their email address or phone number, so it can remember them on their next visit to that business’s website;',
              'the visitor’s IP address, which we use only to limit abuse of the assistant; and',
              'spoken audio, which is turned into text so the assistant can answer. We do not keep voice recordings.',
            ],
          },
          {
            kind: 'paragraph',
            text:
              'The assistant also saves the visitor’s chat history and choices, such as their agreement to chat with an AI and whether the voice is muted, in their own browser. The visitor can clear these at any time by clearing the chat or their browser’s site data.',
          },
          {
            kind: 'paragraph',
            text:
              'If you have talked to a business’s assistant and want to see, correct or delete what you shared, please contact that business. We will help them deal with your request.',
          },
        ],
      },
      {
        id: 'why-we-use-it',
        heading: '4. Why we use your information',
        blocks: [
          {
            kind: 'list',
            items: [
              'To provide the service you signed up for: your account, your assistant, its answers and your console. This is needed to carry out our agreement with you.',
              'To bill you and keep the records the law requires.',
              'To keep the service and its users safe, and to prevent fraud and abuse.',
              'To send you messages about your account, your payments and changes to the service.',
              'To understand, as a whole, how the service is used so we can improve it.',
              'To tell you about new features or offers, only if you have not asked us to stop. Every such message lets you opt out.',
            ],
          },
          {
            kind: 'paragraph',
            text:
              'We do not sell personal information, and we do not use your content or your visitors’ conversations to train AI models.',
          },
        ],
      },
      {
        id: 'who-helps-us',
        heading: '5. Who helps us process it',
        blocks: [
          {
            kind: 'paragraph',
            text:
              'We use these providers to run the service. Each one receives only what it needs for its job, and processes it for us under its own security and privacy commitments:',
          },
          {
            kind: 'list',
            items: [
              'Supabase: our database, sign-in and file storage. Your information is stored on its servers in Ireland, in the European Union.',
              'Vercel: hosts our website and the service.',
              'Groq: the artificial intelligence that writes the assistant’s answers, turns speech into text and gives the assistant its voice. It processes messages and audio in the United States.',
              'Paystack: takes card payments and saves your card for renewals.',
              'Cloudflare: runs the security check on our sign-up and sign-in forms.',
              'Google: signs you in, if you choose to sign in with Google.',
              'Resend: delivers our emails to you, once email sending is switched on.',
            ],
          },
          {
            kind: 'paragraph',
            text:
              'We may also share information where the law requires it, for example with a court or regulator, or with a buyer if the business is ever sold, who would then have to treat it as this policy says.',
          },
        ],
      },
      {
        id: 'outside-south-africa',
        heading: '6. Information sent outside South Africa',
        blocks: [
          {
            kind: 'paragraph',
            text:
              'Because our providers run their services from other countries, your information is stored and processed outside South Africa, mainly in the European Union and the United States. We use providers that are bound by data protection laws or by written agreements that give it a level of protection similar to POPIA, as section 72 of POPIA requires.',
          },
        ],
      },
      {
        id: 'how-long',
        heading: '7. How long we keep it',
        blocks: [
          {
            kind: 'list',
            items: [
              'While your account is active, we keep your information so the service works.',
              `When a plan ends, we keep the account’s information for ${rules.retentionDays} days, so you can come back without starting again. After that, we delete your assistants and their conversations, leads and visitor notes, your usage records and your console activity.`,
              'We keep billing and payment records for 5 years after the payment, as South African tax law requires.',
              `We delete the notes the assistant keeps about a visitor when that visitor has not been back for ${retentionPeriod(VISITOR_NOTE_RETENTION_DAYS)}.`,
              'If you ask us to delete your information sooner, we will, except what the law requires us to keep.',
            ],
          },
        ],
      },
      {
        id: 'security',
        heading: '8. How we keep it safe',
        blocks: [
          {
            kind: 'list',
            items: [
              'Information is encrypted while it travels between your browser and the service.',
              'Each client’s information is kept apart from every other client’s by rules in the database itself.',
              'Passwords are stored only in scrambled form, and the keys for any connections you set up are stored encrypted.',
              'Only people who need it to run the service can reach your information.',
            ],
          },
          {
            kind: 'paragraph',
            text:
              'If we have reason to believe that someone has accessed or taken personal information without permission, we will tell the Information Regulator and the people affected as soon as reasonably possible, as POPIA requires.',
          },
        ],
      },
      {
        id: 'your-rights',
        heading: '9. Your rights',
        blocks: [
          {
            kind: 'paragraph',
            text: 'Under POPIA you may:',
          },
          {
            kind: 'list',
            items: [
              'ask whether we hold personal information about you, and for a copy of it;',
              'ask us to correct information that is wrong, or to delete information we no longer may keep;',
              'object to our using your information, including for direct marketing;',
              'withdraw a consent you gave us; and',
              'complain to the Information Regulator at inforegulator.org.za if you believe we have not handled your information properly.',
            ],
          },
          {
            kind: 'paragraph',
            text:
              'To use any of these rights, contact our information officer at the details in section 1. We may ask you to confirm who you are first, and we will answer within a reasonable time.',
          },
        ],
      },
      {
        id: 'cookies',
        heading: '10. Cookies and browser storage',
        blocks: [
          {
            kind: 'paragraph',
            text:
              'We use only the cookies and browser storage the service needs to work: to keep you signed in, to run the security check on our forms, and in the assistant, to keep a visitor’s chat and choices as section 3 describes. We do not use advertising cookies or tracking for advertising.',
          },
        ],
      },
      {
        id: 'children',
        heading: '11. Children',
        blocks: [
          {
            kind: 'paragraph',
            text:
              'Our service is for businesses, and accounts may only be opened by people aged 18 or older. A client whose website is aimed at children is responsible for getting the consent that POPIA requires before a child’s information is collected.',
          },
        ],
      },
      {
        id: 'changes',
        heading: '12. Changes to this policy',
        blocks: [
          {
            kind: 'paragraph',
            text:
              'We will update this policy when the way we handle personal information changes. For a change that matters to you, we will email you or show a notice in your console before it takes effect.',
          },
        ],
      },
    ],
  };
}

/** A retention window as it reads in the policy: whole years in months, otherwise days. */
export function retentionPeriod(days: number): string {
  return days % 365 === 0 ? `${(days / 365) * 12} months` : `${days} days`;
}
