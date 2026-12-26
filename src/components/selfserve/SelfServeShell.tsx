import Image from 'next/image';
import Link from 'next/link';
import type { CSSProperties, ReactNode } from 'react';
import { themeVariables } from '@/lib/branding/theme';
import { themeFontClasses } from '@/lib/branding/theme-fonts';
import type { SelfServeBrand } from '@/lib/selfserve/direct-brand';

/**
 * The frame of the self-serve pages in the Night studio theme: the direct
 * reseller's logo and name above a frosted glass card on the homepage's
 * picture. The brand colour comes from the brand, through the theme
 * variables (bg-lc-accent, text-lc-accent-text and the rest).
 */
export default function SelfServeShell({
  brand,
  title,
  intro,
  children,
}: {
  brand: SelfServeBrand;
  title: string;
  intro?: string;
  children: ReactNode;
}) {
  const themeStyle = {
    ...themeVariables(brand.accentColor, brand.panelBorder),
    ...(brand.backdropImage ? { '--lc-backdrop-image': `url('${brand.backdropImage}')` } : {}),
  } as CSSProperties;

  return (
    <main
      className={`lc-theme lc-backdrop ${themeFontClasses} flex min-h-screen w-full items-center justify-center bg-fixed px-4 py-10`}
      style={themeStyle}
    >
      <div className="w-full max-w-md">
        <Link href="/" className="mb-6 flex items-center justify-center gap-3" aria-label={`${brand.name} home`}>
          <SelfServeLogo brand={brand} size={44} />
          <span className="font-lc-display text-lg font-bold tracking-tight text-lc-text">{brand.name}</span>
        </Link>
        <div className="lc-panel rounded-2xl p-8">
          <h1 className="font-lc-display text-2xl font-bold text-lc-text">{title}</h1>
          {intro && <p className="mt-2 text-sm text-lc-muted">{intro}</p>}
          <div className="mt-6">{children}</div>
        </div>
      </div>
    </main>
  );
}

function SelfServeLogo({ brand, size }: { brand: SelfServeBrand; size: number }) {
  const { logo } = brand;
  const frame = `inline-flex shrink-0 items-center justify-center overflow-hidden rounded-xl ${logo.onPlate ? 'bg-white shadow' : ''}`;

  if (logo.remote) {
    return (
      <span className={frame} style={{ width: size, height: size }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- The reseller's logo URL comes from the database; next/image remotePatterns cannot list every reseller's host. */}
        <img src={logo.src} alt={logo.alt} width={size} height={size} className="h-full w-full object-contain" />
      </span>
    );
  }

  return (
    <span className={frame} style={{ width: size, height: size }}>
      <Image src={logo.src} alt={logo.alt} width={size} height={size} preload className="h-full w-full object-contain" />
    </span>
  );
}
