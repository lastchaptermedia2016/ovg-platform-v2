import { createClient } from '@/lib/supabase/server';
import { resolveClientTenant } from '@/lib/client/resolveClientTenant';

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  let tenantId: string | null = null;
  if (user?.id) {
    const resolved = await resolveClientTenant(supabase);
    if (resolved.data) {
      tenantId = resolved.data;
    }
  }

  const payload = user
    ? {
        tenantId,
        user: {
          id: user.id,
          email: user.email || undefined,
        },
      }
    : null;

  if (!payload) {
    return <>{children}</>;
  }

  return (
    <>
      {children}
      <script
        id="__INITIAL_SESSION__"
        type="application/json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(payload) }}
      />
    </>
  );
}
