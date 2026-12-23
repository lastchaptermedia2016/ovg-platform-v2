import Image from 'next/image';
import Link from 'next/link';
import type { CSSProperties, ReactNode } from 'react';
import type { SelfServeBrand } from '@/lib/selfserve/direct-brand';

/**
 * The frame of the self-serve pages: the direct reseller's logo and name above
 * a white card. The brand colour is exposed as --ss-accent for buttons and links.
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
  const accentStyle: CSSProperties & Record<'--ss-accent', string> = { '--ss-accent': brand.accentColor };

  return (
    <main
      className="flex min-h-screen w-full items-center justify-center bg-gradient-to-br from-gray-50 to-gray-100 px-4 py-10"
      style={accentStyle}
    >
      <div className="w-full max-w-md">
        <Link href="/" className="mb-6 flex items-center justify-center gap-3" aria-label={`${brand.name} home`}>
          <SelfServeLogo brand={brand} size={44} />
          <span className="text-lg font-bold tracking-tight text-gray-900">{brand.name}</span>
        </Link>
        <div className="rounded-2xl bg-white p-8 shadow-xl">
          <h1 className="text-2xl font-bold text-gray-900">{title}</h1>
          {intro && <p className="mt-2 text-sm text-gray-600">{intro}</p>}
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
