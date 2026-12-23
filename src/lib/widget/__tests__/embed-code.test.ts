import { describe, expect, it } from 'vitest';
import { widgetEmbedHtml, widgetEmbedNextJs, widgetEmbedSrc } from '../embed-code';

const ID = '7c9e6679-7425-40de-944b-e07fc1f90ae7';

describe('widget embed code', () => {
  it('points at this deployment\'s own loader', () => {
    expect(widgetEmbedSrc('https://app.example.com/', ID)).toBe(
      `https://app.example.com/widget/embed?tenant=${ID}`,
    );
  });

  it('encodes the tenant id', () => {
    expect(widgetEmbedSrc('https://a.example', 'a b')).toBe('https://a.example/widget/embed?tenant=a%20b');
  });

  it('builds an HTML tag and a Next.js snippet with no fixed brand or domain', () => {
    const html = widgetEmbedHtml('https://a.example', ID);
    const next = widgetEmbedNextJs('https://a.example', ID);
    expect(html).toBe(`<script src="https://a.example/widget/embed?tenant=${ID}" async></script>`);
    expect(next).toContain(`src="https://a.example/widget/embed?tenant=${ID}"`);
    for (const code of [html, next]) {
      expect(code).not.toMatch(/ovg|zeeder|omniverge|npm install/i);
    }
  });
});
