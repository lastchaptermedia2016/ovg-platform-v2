-- Migration: add tenants.preferred_voice
--
-- preferred_voice is the AI persona name each tenant's system prompt uses
-- ("Default AI voice persona" in src/lib/ai/system-prompt-builder.ts). The
-- tenant prompt profile (src/core/tenant/prompt-profile.ts) selects it, and
-- src/types/database.ts already declares it with default 'hannah', but no
-- earlier migration created it. Without the column, PostgREST fails every
-- query that names it (42703), which is why voice replies lost the tenant's
-- business name.
--
-- Re-runnable: each step reaches the same end state whether or not the column
-- already exists, including a nullable copy created by hand.

ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS preferred_voice TEXT;

UPDATE public.tenants
SET preferred_voice = 'hannah'
WHERE preferred_voice IS NULL OR btrim(preferred_voice) = '';

ALTER TABLE public.tenants
  ALTER COLUMN preferred_voice SET DEFAULT 'hannah';

ALTER TABLE public.tenants
  ALTER COLUMN preferred_voice SET NOT NULL;

COMMENT ON COLUMN public.tenants.preferred_voice IS
  'AI persona name used in the tenant''s system prompt. Defaults to hannah.';
