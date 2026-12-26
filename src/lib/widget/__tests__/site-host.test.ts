import { describe, expect, it } from 'vitest';
import { embeddingSiteHost } from '@/lib/widget/site-host';

describe('embeddingSiteHost', () => {
  it('returns the lower-case host of the page that embeds the widget', () => {
    expect(embeddingSiteHost('https://Shop.Example.co.za/products?id=1', 'ovg-platform-v2.vercel.app')).toBe(
      'shop.example.co.za',
    );
  });

  it('ignores the app itself, with or without a port', () => {
    expect(embeddingSiteHost('https://ovg-platform-v2.vercel.app/client/dashboard', 'ovg-platform-v2.vercel.app')).toBeNull();
    expect(embeddingSiteHost('http://localhost:3000/widget/x', 'localhost:3000')).toBeNull();
  });

  it('ignores a missing, invalid or non-web referrer', () => {
    expect(embeddingSiteHost(null, 'app.example.com')).toBeNull();
    expect(embeddingSiteHost('not a url', 'app.example.com')).toBeNull();
    expect(embeddingSiteHost('file:///C:/page.html', 'app.example.com')).toBeNull();
  });
});
