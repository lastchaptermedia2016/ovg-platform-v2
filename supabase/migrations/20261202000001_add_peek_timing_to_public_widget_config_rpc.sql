-- Add peekDelayMs + peekDurationMs to the public widget config allowlist
--
-- WHY:
--   Tenants can now set when the minimized widget's teaser appears
--   (widget_config.peekDelayMs) and how long it stays if ignored
--   (widget_config.peekDurationMs), both in ms, edited in Studio > Persona.
--   The Studio saved them, but the anonymous embed reads only this function's
--   allowlist, so the widget never received them (2026-12-02, Levers & Locks).
--
-- WHAT THIS MIGRATION DOES:
--   Replaces get_public_widget_config so the allowlisted projection also
--   includes the two timing keys. Unset keys project as JSON null, which the
--   widget reads as its defaults (appears after 3 s; stays). Lookup strategy,
--   LIMIT 1, SECURITY DEFINER and grants are carried over unchanged from
--   20261116000004_add_peek_fields_to_public_widget_config_rpc.sql.
--
-- SECURITY:
--   PRIVATE-BY-DEFAULT allowlist principle preserved: only explicitly listed
--   keys reach the anonymous embed. The two keys are display timings (numbers)
--   — no secrets or prompts. Idempotent via CREATE OR REPLACE / GRANT.

CREATE OR REPLACE FUNCTION get_public_widget_config(p_tenant_id TEXT)
RETURNS TABLE ( widget_config JSONB )
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    jsonb_build_object(
      'branding',         COALESCE(widget_config->'branding', '{}'::jsonb),
      'greeting',         COALESCE(widget_config->'greeting', '""'::jsonb),
      'peekMessage',      COALESCE(widget_config->'peekMessage', '""'::jsonb),
      'peekCta',          COALESCE(widget_config->'peekCta', '""'::jsonb),
      'peekDelayMs',      COALESCE(widget_config->'peekDelayMs', 'null'::jsonb),
      'peekDurationMs',   COALESCE(widget_config->'peekDurationMs', 'null'::jsonb),
      'suggestedActions', COALESCE(widget_config->'suggestedActions', '[]'::jsonb),
      'features',         COALESCE(widget_config->'features', '{}'::jsonb)
    ) AS widget_config
  FROM tenants
  WHERE
    -- UUID-shaped params: match the PK ...
    (p_tenant_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND id = p_tenant_id::uuid)
    OR
    -- ... and ALWAYS match the public tenant_id column (covers UUID-shaped slugs)
    tenant_id = p_tenant_id
  LIMIT 1;
$$;

-- Anon + authenticated may execute the public loader; it returns only scoped data.
GRANT EXECUTE ON FUNCTION get_public_widget_config(TEXT) TO anon, authenticated;

COMMENT ON FUNCTION get_public_widget_config IS
  'Anonymous-safe widget config loader. Returns only branding, greeting, peekMessage, peekCta, peekDelayMs, peekDurationMs, suggestedActions and features, completely isolating internal studio states (incl. widget_studio) and all secrets/prompts.';

DO $$
BEGIN
  RAISE NOTICE 'OVG-PLATFORM-V2: get_public_widget_config now projects peekDelayMs and peekDurationMs';
END $$;
