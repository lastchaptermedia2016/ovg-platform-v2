import type { Metadata } from 'next';
import { platformIcons } from '@/lib/branding/platform-metadata';

/** The platform's own surface, so the browser tab shows the platform mark. */
export const metadata: Metadata = { icons: platformIcons() };

export default function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen flex items-center justify-center">
      {children}
    </div>
  );
}
