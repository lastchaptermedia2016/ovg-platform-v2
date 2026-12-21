// User role management

export type UserRole = "admin" | "reseller" | "client" | "user";

export interface User {
  id: string;
  email: string;
  role?: UserRole;
  /** Set only by the server (service role). The source of a user's role. */
  app_metadata?: {
    role?: UserRole;
  };
  /** Editable by the user themselves, so never used for authorization. */
  user_metadata?: {
    role?: UserRole;
    reseller_id?: string;
    reseller_slug?: string;
  };
}

const KNOWN_ROLES: readonly UserRole[] = ["admin", "reseller", "client", "user"];

/**
 * A user's role comes from app_metadata only. A signed-in user can change
 * their own user_metadata (supabase.auth.updateUser), so a role stored there
 * would let anyone make themselves an admin.
 */
function roleOf(user: User): UserRole {
  const role = user.app_metadata?.role;
  return role && KNOWN_ROLES.includes(role) ? role : "user";
}

export async function getUserRole(user: User): Promise<UserRole> {
  return roleOf(user);
}

export function hasRole(user: User | null, allowedRoles: UserRole[]): boolean {
  if (!user) return false;
  return allowedRoles.includes(roleOf(user));
}

export function isAdmin(user: User | null): boolean {
  return hasRole(user, ["admin"]);
}

export function isReseller(user: User | null): boolean {
  return hasRole(user, ["reseller", "admin"]);
}
