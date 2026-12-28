import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PLATFORM_BRAND, brandName } from '@/config/platform-brand';
import { platformIcons, platformOpenGraph } from '../platform-metadata';

describe('platformIcons', () => {
  it('gives the browser tab the mark at each size, with its size stated', () => {
    const icons = platformIcons();
    expect(icons.icon).toEqual(
      PLATFORM_BRAND.logo.icons.tab.map((image) => ({
        url: image.src,
        sizes: `${image.width}x${image.height}`,
        type: 'image/png',
      })),
    );
  });

  it('gives home screens the solid icon', () => {
    const { apple } = PLATFORM_BRAND.logo.icons;
    expect(platformIcons().apple).toEqual([{ url: apple.src, sizes: `${apple.width}x${apple.height}`, type: 'image/png' }]);
  });
});

describe('platformOpenGraph', () => {
  it('shares the social card under the business name', () => {
    const { socialCard, alt } = PLATFORM_BRAND.logo;
    expect(platformOpenGraph()).toEqual({
      title: brandName(),
      description: PLATFORM_BRAND.description,
      images: [{ url: socialCard.src, width: socialCard.width, height: socialCard.height, alt }],
    });
  });
});

describe('white-label pages', () => {
  it('get no site-wide icon, so a reseller\'s customers never see the platform mark', () => {
    // A file icon at the app root would apply to every route, the client
    // consoles and the widget included. Platform pages set theirs in metadata.
    for (const name of ['favicon.ico', 'icon.png', 'icon.svg', 'apple-icon.png']) {
      expect(existsSync(join(process.cwd(), 'src', 'app', name)), name).toBe(false);
    }
  });
});
