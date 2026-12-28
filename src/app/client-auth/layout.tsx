import type { Metadata } from 'next';
import type { CSSProperties, ReactNode } from 'react';
import { PLATFORM_BRAND } from '@/config/platform-brand';
import { THEME_PORTAL_ID, themeVariables } from '@/lib/branding/theme';
import { platformIcons } from '@/lib/branding/platform-metadata';
import { themeFontClasses } from '@/lib/branding/theme-fonts';

/** The platform's own surface, so the browser tab shows the platform mark. */
export const metadata: Metadata = { icons: platformIcons() };

/**
 * The client login in the Night studio theme. A client reaches this page
 * before their reseller is known, so it carries the platform brand: its accent
 * and its picture behind the glass. The console itself shows the reseller's.
 */
export default function ClientAuthLayout({ children }: { children: ReactNode }) {
  const themeStyle = {
    ...themeVariables(PLATFORM_BRAND.colors.accent, PLATFORM_BRAND.colors.border),
    '--lc-backdrop-image': `url('${PLATFORM_BRAND.backdropImage}')`,
  } as CSSProperties;

  return (
    <div
      className={`lc-theme lc-backdrop ${themeFontClasses} min-h-screen w-full bg-fixed relative`}
      style={themeStyle}
    >
      <div className="relative z-10">{children}</div>
      {/* Modals portal here so they keep the theme (see THEME_PORTAL_ID) */}
      <div id={THEME_PORTAL_ID} />
    </div>
  );
}
