import { LEGAL_BILLING_RULES, LEGAL_OWNER, detail } from './owner';
import type { LegalBillingRules, LegalDocument, LegalOwner } from './types';

/**
 * The terms of service between the platform and the business that signs up.
 * Written for South African law (Consumer Protection Act, Electronic
 * Communications and Transactions Act, POPIA).
 */
export function termsOfService(
  owner: LegalOwner = LEGAL_OWNER,
  rules: LegalBillingRules = LEGAL_BILLING_RULES,
): LegalDocument {
  const name = owner.tradingName;
  const vat = owner.vatNumber
    ? `${name} is registered for VAT under number ${owner.vatNumber}, and prices include VAT at the current rate.`
    : `${name} is not registered for VAT, so no VAT is added to our prices.`;

  return {
    slug: 'terms',
    title: 'Terms of service',
    summary:
      `These terms are the agreement between ${name} and the business that signs up for our website assistant. ` +
      'Please read them, and the section on the limits of our liability in particular, before you tick the box at sign-up.',
    sections: [
      {
        id: 'who-we-are',
        heading: '1. Who we are',
        blocks: [
          {
            kind: 'paragraph',
            text:
              `${name} is a business trading in South Africa as a sole proprietorship owned by ${detail(owner.proprietorName)}. ` +
              `In these terms "we", "us" and "our" mean ${name}, and "you" means the business that opens an account, and the person who opens it on the business's behalf.`,
          },
          {
            kind: 'list',
            items: [
              `Address for legal notices: ${detail(owner.physicalAddress)}`,
              `Email: ${detail(owner.email)}`,
              `Phone and WhatsApp: ${detail(owner.phone)}`,
              vat,
            ],
          },
        ],
      },
      {
        id: 'the-service',
        heading: '2. What we provide',
        blocks: [
          {
            kind: 'paragraph',
            text:
              'We provide a chat and voice assistant that you add to your website (the "assistant"), and an online console where you set it up, give it information about your business and see its conversations and leads (together, the "service").',
          },
          {
            kind: 'paragraph',
            text:
              'A new account starts in preview. In preview you can try the assistant inside your console, with a small allowance, at no cost. The assistant only works on your website once a paid plan is active.',
          },
          {
            kind: 'paragraph',
            text:
              'We keep improving the service, so features can change. If a change takes away something your paid plan includes, we will tell you before it happens, and you may cancel as set out in section 6.',
          },
        ],
      },
      {
        id: 'your-account',
        heading: '3. Your account',
        blocks: [
          {
            kind: 'list',
            items: [
              'The person who opens the account must be 18 or older and must have the authority to agree to these terms for the business.',
              'Give us correct details and keep them up to date, including the email address we send account and billing messages to.',
              'Keep your password private. You are responsible for what is done with your login, and you must tell us straight away if you think someone else has used it.',
            ],
          },
        ],
      },
      {
        id: 'plans-and-payment',
        heading: '4. Plans, prices and payment',
        blocks: [
          {
            kind: 'list',
            items: [
              'Our plans, their allowances (conversations, voice minutes, websites and assistants) and their prices are shown on our website and in your console. The price you pay is the one shown when you buy.',
              `Prices are in South African rand. ${vat}`,
              `For now, paid plans can be bought only by businesses in ${rules.checkoutCountries.includes('ZA') ? 'South Africa' : 'the countries shown at checkout'}.`,
              'Plans are paid monthly in advance. You pay at checkout through our payment provider, Paystack, and the card you use is saved with Paystack so that each renewal and any top-up you buy is charged to it. We never see or keep your full card number.',
              'When you save a new card, Paystack takes a small check payment, which we refund straight away.',
              'Your allowance starts again at the start of each billing period. Allowance you do not use in a period does not carry over.',
              `Top-up packs add conversations or voice minutes on top of your plan's allowance. A pack lasts ${rules.packValidityDays} days from the day you buy it, or until it is used up, whichever comes first.`,
              'When your allowance and any packs are used up, the assistant stops starting new conversations on your website until your next billing period or until you add a top-up.',
              'An upgrade to a bigger plan starts at once, and your saved card pays the difference for the rest of the current period. A move to a smaller plan starts at your next renewal, and you need to remove any assistants the smaller plan does not include first.',
            ],
          },
        ],
      },
      {
        id: 'missed-payments',
        heading: '5. Missed payments',
        blocks: [
          {
            kind: 'paragraph',
            text: `If a renewal payment fails, we tell you and try your card again over the next ${rules.graceDays} days, and the assistant stays live in that time.`,
          },
          {
            kind: 'list',
            items: [
              `If the payment still has not gone through after ${rules.graceDays} days, the assistant goes offline on your website. Your account and its information stay as they are, and paying at checkout brings the assistant back.`,
              `If an offline account stays unpaid for ${rules.suspendDays} days, your plan ends.`,
              `We keep the information of an ended account for ${rules.retentionDays} days, so you can come back without starting again, and then we delete it, as our privacy policy explains.`,
            ],
          },
        ],
      },
      {
        id: 'cancelling',
        heading: '6. Cancelling',
        blocks: [
          {
            kind: 'list',
            items: [
              'There is no fixed term. You can cancel your plan at any time in your console.',
              'After you cancel, the assistant stays live until the end of the period you have paid for, and we do not charge your card again. After that, your plan ends and section 5 applies to your information.',
              'We do not refund part of a period you have paid for, or unused top-up packs, except where the law gives you the right to a refund.',
              'If the cooling-off right in section 44 of the Electronic Communications and Transactions Act applies to you, you may cancel within 7 days of your first payment and we will refund that payment in full, unless you already put the assistant live on your website in those 7 days. Putting it live is your agreement that the service begins before the 7 days are over.',
              'Refunds are paid back to the card you paid with.',
            ],
          },
        ],
      },
      {
        id: 'your-content',
        heading: '7. Your content and your website visitors',
        blocks: [
          {
            kind: 'paragraph',
            text:
              'Everything you put into the service stays yours: your business details, the knowledge you give the assistant, your logo and branding, and the conversations and leads from your website. You let us use it only to run the service for you, keep it safe and support you.',
          },
          {
            kind: 'paragraph',
            text:
              'When people on your website talk to your assistant, you decide why and how their personal information is collected, so under the Protection of Personal Information Act (POPIA) you are the responsible party and we are your operator. As your operator we:',
          },
          {
            kind: 'list',
            items: [
              'use your visitors’ personal information only to run the service for you, and never for our own marketing or to train AI models;',
              'keep it secure, with the measures described in our privacy policy, and require the same of the providers we use to run the service;',
              'tell you without undue delay if we have reason to believe it was accessed or taken by someone without permission;',
              'help you answer a visitor who asks to see, correct or delete their information; and',
              'delete it when your account ends, as section 5 describes.',
            ],
          },
          {
            kind: 'paragraph',
            text:
              'You are responsible for having the right to use what you give the assistant, for the information it gives your visitors based on that content, and for telling your visitors, in your own privacy notice, that your website uses an AI assistant and how you use what they share.',
          },
        ],
      },
      {
        id: 'acceptable-use',
        heading: '8. Using the service fairly',
        blocks: [
          {
            kind: 'paragraph',
            text: 'You may not use the service, or let anyone else use it, to:',
          },
          {
            kind: 'list',
            items: [
              'break the law, or mislead, harass or harm anyone;',
              'pretend to be another person or business;',
              'send unsolicited marketing, or collect people’s details for it without their consent;',
              'give medical, legal or financial advice that people would rely on without a qualified person involved;',
              'test, break or get around the service’s security or limits, overload it, copy it or take its software apart; or',
              'resell the service, unless you have a reseller or agency agreement with us.',
            ],
          },
          {
            kind: 'paragraph',
            text:
              'If you do, we may take the assistant offline or suspend your account. Where we can, we will tell you first and give you a fair chance to put it right.',
          },
        ],
      },
      {
        id: 'ai-answers',
        heading: '9. Answers given by the assistant',
        blocks: [
          {
            kind: 'paragraph',
            text:
              'The assistant writes and speaks its answers automatically, using artificial intelligence and the information you give it. Like any AI, it can get things wrong or misunderstand a question. Check what it says about prices, stock, availability and anything else important, keep its information up to date, and use its hand-over to a person where a visitor needs one.',
          },
        ],
      },
      {
        id: 'availability',
        heading: '10. Availability and support',
        blocks: [
          {
            kind: 'paragraph',
            text:
              'We work to keep the service running and to fix problems quickly, but we cannot promise it will never be interrupted. It depends on providers such as our hosting, database, AI and payment providers, and it sometimes needs maintenance. For help, contact us by email or WhatsApp at the details in section 1.',
          },
        ],
      },
      {
        id: 'our-property',
        heading: '11. Our property',
        blocks: [
          {
            kind: 'paragraph',
            text:
              `The platform, its software, its design and the ${name} name and logo belong to us. These terms let you use the service while your account is active, and give you no other rights in it. If you send us ideas or feedback, we may use them without owing you anything.`,
          },
        ],
      },
      {
        id: 'liability',
        heading: '12. Limits on our liability (please read)',
        blocks: [
          {
            kind: 'paragraph',
            text: 'This section limits what we are responsible for. As far as the law allows:',
          },
          {
            kind: 'list',
            items: [
              'we are not responsible for indirect or consequential loss, such as lost profits, lost sales or lost business opportunities, or for loss caused by an answer the assistant gave from the information you provided;',
              'we are not responsible for interruptions caused by events outside our reasonable control, including outages at the providers we rely on and loadshedding; and',
              'our total responsibility to you for all claims is limited to the fees you paid us in the 3 months before the event that caused the claim.',
            ],
          },
          {
            kind: 'paragraph',
            text:
              'Nothing in these terms limits our responsibility for loss caused by our gross negligence or fraud, or takes away any right you have under the Consumer Protection Act that the law does not allow to be taken away.',
          },
          {
            kind: 'paragraph',
            text:
              'You are responsible to us for loss we suffer because of a claim by someone else that arises from your content, or from your use of the service against these terms or the law.',
          },
        ],
      },
      {
        id: 'ending',
        heading: '13. When we may end the service',
        blocks: [
          {
            kind: 'list',
            items: [
              'We may end your account if you seriously break these terms and do not put it right within a fair time after we tell you, or straight away if the breach puts people or the service at risk.',
              'We may stop offering the service altogether. If we do, we will give you at least 30 days’ notice and refund what you paid for any period after the service stops.',
            ],
          },
        ],
      },
      {
        id: 'changes',
        heading: '14. Changes to these terms',
        blocks: [
          {
            kind: 'paragraph',
            text:
              'We may update these terms. For a change that matters to you, we will email you or show a notice in your console at least 14 days before it takes effect. If you do not agree, you may cancel before then. If you keep using the service after the change takes effect, the new terms apply.',
          },
        ],
      },
      {
        id: 'law-and-disputes',
        heading: '15. Law, disputes and notices',
        blocks: [
          {
            kind: 'list',
            items: [
              'These terms are governed by the law of South Africa, and the courts of South Africa may decide any dispute about them.',
              'If something goes wrong, please contact us first. Most problems are quickest to fix that way. Your rights to go to the National Consumer Commission, the Information Regulator or a court are not affected.',
              `We send notices to the email address on your account. You can send us notices by email, and legal documents to the address in section 1.`,
            ],
          },
        ],
      },
    ],
  };
}
