import Image from "next/image";
import { PLATFORM_BRAND, brandName, type PlatformBrand } from "@/config/platform-brand";

interface BrandMarkProps {
  /** Rendered size of the mark in CSS pixels (it is square). */
  size: number;
  /** Show the text wordmark beside the mark. */
  withWordmark?: boolean;
  /** Preload the image, for the copy that is visible on first paint. */
  preload?: boolean;
  brand?: PlatformBrand;
}

/**
 * The gold brain on its own. The file is see-through and drawn for dark
 * backgrounds, so it sits directly on the page.
 */
export function BrandLogo({ size, preload = false, brand = PLATFORM_BRAND }: Omit<BrandMarkProps, "withWordmark">) {
  const { mark, alt } = brand.logo;

  return (
    <Image
      src={mark.src}
      alt={alt}
      width={size}
      height={size}
      preload={preload}
      className="shrink-0 object-contain"
      style={{ width: size, height: size }}
    />
  );
}

/**
 * The full logo, brain above the wordmark, in its dark-background version
 * ("Lastchapter" light, "AI" red).
 */
export function BrandLockup({
  width,
  preload = false,
  className = "",
  brand = PLATFORM_BRAND,
}: {
  /** Rendered width in CSS pixels; the height follows the file's proportions. */
  width: number;
  preload?: boolean;
  className?: string;
  brand?: PlatformBrand;
}) {
  const { lockupOnDark, alt } = brand.logo;
  const height = Math.round((width * lockupOnDark.height) / lockupOnDark.width);

  return (
    <Image
      src={lockupOnDark.src}
      alt={alt}
      width={width}
      height={height}
      preload={preload}
      className={`h-auto max-w-full ${className}`}
    />
  );
}

/** The wordmark as text: the lead word in paper colour, the accent word in red. */
export function BrandWordmark({ className = "", brand = PLATFORM_BRAND }: { className?: string; brand?: PlatformBrand }) {
  return (
    <span className={`font-bold tracking-tight ${className}`} aria-label={brandName(brand)}>
      <span style={{ color: brand.colors.paper }}>{brand.wordmark.lead}</span>{" "}
      <span style={{ color: brand.colors.accent }}>{brand.wordmark.accent}</span>
    </span>
  );
}

export function BrandMark({ size, withWordmark = true, preload = false, brand = PLATFORM_BRAND }: BrandMarkProps) {
  return (
    <span className="inline-flex items-center gap-3">
      <BrandLogo size={size} preload={preload} brand={brand} />
      {withWordmark && <BrandWordmark brand={brand} className="text-lg sm:text-xl" />}
    </span>
  );
}
