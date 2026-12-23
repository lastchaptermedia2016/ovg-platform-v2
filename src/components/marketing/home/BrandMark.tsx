import Image from "next/image";
import { PLATFORM_BRAND, brandName, type PlatformBrand } from "@/config/platform-brand";

interface BrandMarkProps {
  /** Rendered size of the logo in CSS pixels (it is square). */
  size: number;
  /** Show the text wordmark beside the logo. */
  withWordmark?: boolean;
  /** Preload the logo, for the copy that is visible on first paint. */
  preload?: boolean;
  brand?: PlatformBrand;
}

/**
 * The platform logo, placed so it stays legible on the dark homepage. Artwork
 * drawn on a light background sits on a plate of the brand's paper colour
 * (its own background); dark or transparent artwork sits directly on the page.
 */
export function BrandLogo({ size, preload = false, brand = PLATFORM_BRAND }: Omit<BrandMarkProps, "withWordmark">) {
  const { logo, colors } = brand;
  const onPlate = logo.artwork === "light";

  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden ${onPlate ? "rounded-xl shadow-lg shadow-black/40" : ""}`}
      style={{ width: size, height: size, backgroundColor: onPlate ? colors.paper : undefined }}
    >
      <Image
        src={logo.src}
        alt={logo.alt}
        width={size}
        height={size}
        preload={preload}
        className="h-full w-full object-contain"
      />
    </span>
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
