import { toBrandColor, toHttpsUrl, type EmailBrand } from './brand';

/**
 * Every template describes its email as structured content and this module
 * turns it into HTML and plain text. Templates never write markup, so every
 * value is escaped in one place and the two versions never drift apart.
 */

export interface EmailAction {
  label: string;
  /** Absolute http(s) URL. Anything else is rejected. */
  url: string;
}

export interface EmailContent {
  subject: string;
  /** Inbox preview line, hidden in the body. */
  preheader: string;
  heading: string;
  /** Plain-text paragraphs, escaped on render. */
  paragraphs: string[];
  action: EmailAction | null;
}

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

/** Neutral styling used whatever the brand; the brand only supplies the accent. */
const NEUTRAL = {
  page: '#f4f4f5',
  card: '#ffffff',
  text: '#27272a',
  muted: '#71717a',
  rule: '#e4e4e7',
  accentFallback: '#27272a',
} as const;

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Only absolute http(s) links may become buttons; javascript:, data: and relative URLs throw. */
export function assertActionUrl(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`Email action URL must be absolute: ${JSON.stringify(url)}`);
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`Email action URL must use http or https: ${JSON.stringify(url)}`);
  }
  return parsed.toString();
}

/** Picks black or white button text, whichever reads better on the accent (WCAG relative luminance). */
export function readableTextOn(hex: string): '#000000' | '#ffffff' {
  const channel = (offset: number): number => {
    const c = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
  return luminance > 0.179 ? '#000000' : '#ffffff';
}

/** "Hi Thandi," or "Hi," when the name is unknown. */
export function greeting(recipientName: string | null | undefined): string {
  const name = recipientName?.trim();
  return name ? `Hi ${name},` : 'Hi,';
}

function footerText(brand: EmailBrand): string {
  return `You're receiving this email about your ${brand.name} account.`;
}

function renderHtml(brand: EmailBrand, content: EmailContent): string {
  const accent = toBrandColor(brand.primaryColor) ?? NEUTRAL.accentFallback;
  const logoUrl = toHttpsUrl(brand.logoUrl);
  const name = escapeHtml(brand.name);

  const header = logoUrl
    ? `<img src="${escapeHtml(logoUrl)}" alt="${name}" height="40" style="display:block;height:40px;width:auto;border:0;">`
    : `<span style="font-size:20px;font-weight:700;color:${NEUTRAL.text};">${name}</span>`;

  const paragraphs = content.paragraphs
    .map(
      (p) =>
        `<p style="margin:0 0 16px;font-size:16px;line-height:24px;color:${NEUTRAL.text};">${escapeHtml(p)}</p>`,
    )
    .join('');

  const button = content.action
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 8px;"><tr><td style="border-radius:6px;background:${accent};">` +
      `<a href="${escapeHtml(assertActionUrl(content.action.url))}" style="display:inline-block;padding:12px 24px;font-size:16px;font-weight:600;color:${readableTextOn(accent)};text-decoration:none;border-radius:6px;">${escapeHtml(content.action.label)}</a>` +
      `</td></tr></table>`
    : '';

  return [
    '<!DOCTYPE html>',
    '<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
    `<title>${escapeHtml(content.subject)}</title></head>`,
    `<body style="margin:0;padding:0;background:${NEUTRAL.page};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">`,
    `<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(content.preheader)}</div>`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${NEUTRAL.page};"><tr><td align="center" style="padding:32px 16px;">`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;background:${NEUTRAL.card};border-radius:8px;border-top:4px solid ${accent};">`,
    `<tr><td style="padding:24px 32px 0;">${header}</td></tr>`,
    `<tr><td style="padding:24px 32px 8px;">`,
    `<h1 style="margin:0 0 16px;font-size:22px;line-height:30px;color:${NEUTRAL.text};">${escapeHtml(content.heading)}</h1>`,
    paragraphs,
    button,
    `</td></tr>`,
    `<tr><td style="padding:16px 32px 24px;border-top:1px solid ${NEUTRAL.rule};font-size:13px;line-height:20px;color:${NEUTRAL.muted};">${escapeHtml(footerText(brand))}</td></tr>`,
    '</table></td></tr></table></body></html>',
  ].join('');
}

function renderText(brand: EmailBrand, content: EmailContent): string {
  const lines = [content.heading, '', ...content.paragraphs.flatMap((p) => [p, ''])];
  if (content.action) lines.push(`${content.action.label}: ${assertActionUrl(content.action.url)}`, '');
  lines.push('--', footerText(brand));
  return lines.join('\n');
}

export function renderEmail(brand: EmailBrand, content: EmailContent): RenderedEmail {
  if (!brand.name.trim()) throw new Error('Email brand name is empty.');
  return {
    subject: content.subject,
    html: renderHtml(brand, content),
    text: renderText(brand, content),
  };
}
