/**
 * The tenant fields an AI reply is built from (business name, persona, brand
 * colours, operator prompt, widget config, TTS voice), loaded in one place.
 *
 * Every column named here must exist on `public.tenants`. A missing column
 * makes PostgREST fail the whole query, so this loader reports that failure
 * to its caller instead of returning nothing: a silent null used to let the
 * voice pipeline answer as "your business" whenever a column was absent.
 *
 * Callers look the tenant up by its internal UUID (`tenants.id`), which every
 * route has already resolved and access-checked before it reaches the model.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { TenantBrandingInput } from '@/lib/ai/system-prompt-builder';

/**
 * `provider` embeds the tenant's reseller name (through the one foreign key
 * tenants.reseller_id -> resellers.id). It is the brand the assistant may
 * name as its provider ("powered by ...") when the tenant shows the badge.
 */
export const TENANT_PROMPT_PROFILE_COLUMNS =
  'id, tenant_id, name, branding_colors, system_prompt, preferred_voice, voice_id, pricing_tier_key, show_ovg_branding, widget_config, provider:resellers!tenants_reseller_id_fkey(name)';

/** JSONB columns: older rows may hold a JSON string; anything else reads as empty. */
const jsonObject = z.preprocess((value) => {
  if (typeof value === 'string') {
    try {
      return JSON.parse(value);
    } catch {
      return null;
    }
  }
  return value;
}, z.record(z.unknown()).nullable().catch(null));

/**
 * Identity is required. The other fields are optional in the row shape only:
 * a column missing from the table fails the query itself (above), so a
 * nullable field here never hides a schema gap.
 */
const TenantPromptProfileSchema = z.object({
  id: z.string(),
  tenant_id: z.string(),
  name: z.string(),
  branding_colors: jsonObject.optional(),
  system_prompt: z.string().nullish(),
  preferred_voice: z.string().nullish(),
  voice_id: z.string().nullish(),
  pricing_tier_key: z.string().nullish(),
  show_ovg_branding: z.boolean().nullish(),
  widget_config: jsonObject.optional(),
  // Null when the caller cannot read the reseller row (RLS) or the tenant has none.
  provider: z.object({ name: z.string() }).nullish().catch(null),
});

export type TenantPromptProfile = z.infer<typeof TenantPromptProfileSchema> & TenantBrandingInput;

export type TenantPromptProfileResult =
  | { ok: true; profile: TenantPromptProfile }
  | { ok: false; reason: 'not_found' }
  | { ok: false; reason: 'query_failed'; code: string | null; message: string }
  | { ok: false; reason: 'invalid_row'; message: string };

export async function loadTenantPromptProfile(
  client: SupabaseClient,
  tenantInternalId: string,
): Promise<TenantPromptProfileResult> {
  let response: { data: unknown; error: { code?: string; message: string } | null };
  try {
    response = await client
      .from('tenants')
      .select(TENANT_PROMPT_PROFILE_COLUMNS)
      .eq('id', tenantInternalId)
      .maybeSingle();
  } catch (err) {
    return {
      ok: false,
      reason: 'query_failed',
      code: null,
      message: err instanceof Error ? err.message : String(err),
    };
  }

  if (response.error) {
    return {
      ok: false,
      reason: 'query_failed',
      code: response.error.code ?? null,
      message: response.error.message,
    };
  }
  if (!response.data) {
    return { ok: false, reason: 'not_found' };
  }

  const parsed = TenantPromptProfileSchema.safeParse(response.data);
  if (!parsed.success) {
    return {
      ok: false,
      reason: 'invalid_row',
      message: parsed.error.issues
        .map((issue) => `${issue.path.join('.') || 'row'}: ${issue.message}`)
        .join('; '),
    };
  }
  return { ok: true, profile: parsed.data };
}

/** One log line for a failed load; carries no tenant content, only the cause. */
export function describeTenantPromptProfileFailure(
  result: Exclude<TenantPromptProfileResult, { ok: true }>,
): string {
  switch (result.reason) {
    case 'not_found':
      return 'tenant row not found';
    case 'query_failed':
      return `query failed${result.code ? ` (${result.code})` : ''}: ${result.message}`;
    case 'invalid_row':
      return `row did not match the prompt profile: ${result.message}`;
  }
}
