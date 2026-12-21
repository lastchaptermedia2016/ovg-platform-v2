/**
 * Access gate for the shared voice and chat routes (/api/ai/speech,
 * /api/ai/stt, /api/chat/voice, /api/chat/send-anon).
 *
 * Two kinds of caller reach these routes:
 *
 *  1. Signed-in users (reseller and client consoles). Identified by their
 *     Supabase session cookie; limited per user through check_rate_limit.
 *  2. Anonymous widget visitors. They must name a tenant that exists and is
 *     active, and pass the same dual-key limiter the widget chat route uses
 *     (per IP and per tenant), keyed on the tenant's internal id so a slug
 *     and its UUID share one budget.
 *
 * The gate decides and reports; each route keeps its own response format
 * (for example the speech route's CORS headers).
 */

import { getAuthenticatedUser } from '@/lib/auth/server';
import { getTenantBySlug, type Tenant } from '@/core/tenant/db';
import { supabaseAdmin } from '@/lib/supabase/admin';
import {
  isAnonRateLimited,
  isUserRateLimited,
  type RateLimitScope,
} from '@/lib/rate-limit/tenant-rate-limit';
import { isValidTenantIdentifier } from '@/lib/security/public-ai-limits';

export type AiRouteCaller =
  | { kind: 'user'; userId: string }
  | { kind: 'anon'; tenant: Tenant };

export type AiRouteGateResult =
  | { ok: true; caller: AiRouteCaller }
  | { ok: false; status: 400 | 404 | 429; error: string };

/** First address in X-Forwarded-For, then X-Real-IP, else 'unknown'. */
export function clientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0]?.trim() || 'unknown';
  return request.headers.get('x-real-ip') ?? 'unknown';
}

export async function gateAiRoute(
  request: Request,
  options: { scope: RateLimitScope; tenantIdentifier: unknown },
): Promise<AiRouteGateResult> {
  const { userId } = await getAuthenticatedUser();

  if (userId) {
    const limit = await isUserRateLimited(userId, options.scope);
    if (limit.limited) {
      return { ok: false, status: 429, error: 'Rate limited. Please try again later.' };
    }
    return { ok: true, caller: { kind: 'user', userId } };
  }

  if (!isValidTenantIdentifier(options.tenantIdentifier)) {
    return { ok: false, status: 400, error: 'tenantId is required' };
  }

  const tenant = await getTenantBySlug(options.tenantIdentifier, supabaseAdmin);
  if (!tenant || !tenant.is_active) {
    return { ok: false, status: 404, error: 'Unknown tenant' };
  }

  const limit = await isAnonRateLimited(tenant.id, clientIp(request), options.scope);
  if (limit.limited) {
    return { ok: false, status: 429, error: 'Rate limited. Please try again later.' };
  }

  return { ok: true, caller: { kind: 'anon', tenant } };
}
