import { supabaseAdmin } from '@/lib/supabase/admin';

/**
 * Anonymous rate limiting for public, unauthenticated widget endpoints.
 *
 * Shared Supabase-backed counter (see migration 20260718_anon_rate_limit.sql).
 * NOT an in-process Map: the widget embed runs on arbitrary third-party domains
 * with no session, and the app may be deployed serverless (per-request processes
 * with no shared memory), where an in-process limiter would be silently broken.
 *
 * DUAL-KEY THREAT MODEL — both checks run on every anon request:
 *   1. composite  `t:<tenantId>|ip:<ip>`  -> single-IP burst cap (low)
 *   2. tenant     `t:<tenantId>`           -> global tenant volume cap (higher, no IP)
 * Key #2 catches a botnet ROTATING source IPs: each rotated IP gets a fresh
 * composite bucket that never trips, so only the tenant key detects the
 * collective volume crossing the tenant ceiling. A request is blocked if EITHER
 * key is exceeded.
 *
 * IMPORTANT — CORS is NOT a security boundary here. This route returns
 * `Access-Control-Allow-Origin: '*'` because the product must work on arbitrary
 * client domains; a tenantId is already public by design. Therefore ANYONE with
 * a tenantId can call this endpoint from anywhere. Rate limiting (this module)
 * is the actual abuse boundary, not CORS. This is a deliberate, documented
 * tradeoff — not an assumed-safe default.
 *
 * FAIL-OPEN: a DB error is treated as "not limited" so an infra blip never locks
 * out legitimate visitors.
 */

export const RATE_LIMIT_MAX_PER_IP = 15;
export const RATE_LIMIT_MAX_PER_TENANT = 200;
/** Per signed-in user, per scope, per window (see isUserRateLimited). */
export const RATE_LIMIT_MAX_PER_USER = 60;
export const RATE_LIMIT_WINDOW_SECONDS = 60;

/**
 * Optional bucket namespace. A route that passes a scope gets its own budget,
 * so one voice turn (speech-to-text + chat + text-to-speech) does not spend
 * three hits of a single shared per-IP allowance. Omitting the scope keeps the
 * original, unscoped keys used by the widget chat routes.
 */
export type RateLimitScope =
  | 'tts'
  | 'stt'
  // The widget's lead form (shown when the account has no conversations left).
  | 'widget-lead'
  // Signed-in console routes that call the model (see gateSignedInAiRoute).
  | 'ai-generate-response'
  | 'ai-extract-client-info'
  | 'ai-sync-brand'
  | 'ai-apply-vibe'
  | 'ai-voice-design'
  | 'ai-automotive'
  // The client console's assistant and the Studio test chat (/api/client/process-command).
  | 'client-command';

export interface RateLimitResult {
  limited: boolean;
  reason?: 'per_ip' | 'per_tenant' | 'per_user';
  hits?: number;
}

async function checkKey(key: string, max: number): Promise<{ exceeded: boolean; hits: number }> {
  const { data, error } = await supabaseAdmin.rpc('check_rate_limit', {
    p_key: key,
    p_max: max,
    p_window_seconds: RATE_LIMIT_WINDOW_SECONDS,
  });
  if (error) return { exceeded: false, hits: 0 }; // fail open
  const row = (data as { exceeded: boolean; hits: number }[] | null)?.[0];
  return { exceeded: row?.exceeded ?? false, hits: row?.hits ?? 0 };
}

function scopePrefix(scope?: RateLimitScope): string {
  return scope ? `s:${scope}|` : '';
}

/**
 * Returns whether the anon request should be blocked. Checks the composite
 * (per-IP) key first, then the global tenant key. Either exceeding => blocked.
 */
export async function isAnonRateLimited(
  tenantId: string,
  ip: string,
  scope?: RateLimitScope,
): Promise<RateLimitResult> {
  const prefix = scopePrefix(scope);
  const composite = await checkKey(`${prefix}t:${tenantId}|ip:${ip}`, RATE_LIMIT_MAX_PER_IP);
  if (composite.exceeded) {
    return { limited: true, reason: 'per_ip', hits: composite.hits };
  }
  const tenant = await checkKey(`${prefix}t:${tenantId}`, RATE_LIMIT_MAX_PER_TENANT);
  if (tenant.exceeded) {
    return { limited: true, reason: 'per_tenant', hits: tenant.hits };
  }
  return { limited: false };
}

/**
 * Per-user limit for signed-in callers of the shared AI routes (reseller and
 * client consoles). Same Supabase counter and fail-open behaviour as the anon
 * limiter; the key is the Supabase auth user id, never a client-supplied value.
 */
export async function isUserRateLimited(
  userId: string,
  scope: RateLimitScope,
): Promise<RateLimitResult> {
  const result = await checkKey(`${scopePrefix(scope)}u:${userId}`, RATE_LIMIT_MAX_PER_USER);
  if (result.exceeded) {
    return { limited: true, reason: 'per_user', hits: result.hits };
  }
  return { limited: false };
}
