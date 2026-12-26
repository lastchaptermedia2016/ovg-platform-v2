import { getAuthenticatedUser } from '@/lib/auth/server'
import { redirect } from 'next/navigation'
import { SignOutButton } from '@/components/auth/SignOutButton'

export const dynamic = 'force-dynamic'

export default async function MasterGateLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const { user, error } = await getAuthenticatedUser()

  if (error || !user || user.app_metadata?.role !== 'super_admin') {
    redirect('/master-gate/login')
  }

  return (
    <div className="min-h-screen bg-gray-950 text-white">
      <header className="flex items-center justify-end gap-3 border-b border-white/10 px-6 py-3 md:px-12">
        <span className="truncate text-xs text-gray-400">{user.email}</span>
        <SignOutButton redirectTo="/master-gate/login" variant="admin" />
      </header>
      {children}
    </div>
  )
}