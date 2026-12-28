import { PLATFORM_BRAND, brandName, type BrandImage, type PlatformBrand } from '@/config/platform-brand';

/**
 * Next.js metadata for the platform's own pages: the browser tab icon and the
 * link preview.
 *
 * Only pages that carry the platform brand set these (the homepage, sign-up,
 * onboarding, the logins, the reseller and admin consoles). The client
 * consoles and the widget are white-label, so they set no platform icon and a
 * reseller's customers never see it.
 */
export interface PlatformIconDescriptor {
  url: string;
  sizes: string;
  type: 'image/png';
}

export interface PlatformIcons {
  icon: PlatformIconDescriptor[];
  apple: PlatformIconDescriptor[];
}

export interface PlatformOpenGraph {
  title: string;
  description: string;
  images: { url: string; width: number; height: number; alt: string }[];
}

function pngIcon(image: BrandImage): PlatformIconDescriptor {
  return { url: image.src, sizes: `${image.width}x${image.height}`, type: 'image/png' };
}

/** The `icons` field of a page's or layout's metadata. */
export function platformIcons(brand: PlatformBrand = PLATFORM_BRAND): PlatformIcons {
  return {
    icon: brand.logo.icons.tab.map(pngIcon),
    apple: [pngIcon(brand.logo.icons.apple)],
  };
}

/** The `openGraph` field: the social card under the business name. */
export function platformOpenGraph(brand: PlatformBrand = PLATFORM_BRAND): PlatformOpenGraph {
  const { socialCard, alt } = brand.logo;
  return {
    title: brandName(brand),
    description: brand.description,
    images: [{ url: socialCard.src, width: socialCard.width, height: socialCard.height, alt }],
  };
}
