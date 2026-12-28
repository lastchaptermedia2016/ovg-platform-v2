import type { Metadata } from 'next';
import { platformIcons } from '@/lib/branding/platform-metadata';

/** The platform's own surface, so the browser tab shows the platform mark. */
export const metadata: Metadata = { icons: platformIcons() };

export const dynamic = 'force-dynamic'

export default async function MasterGateLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return <div className="min-h-screen bg-gray-950 text-white">{children}</div>
}