/**
 * The anonymous embed only sees what get_public_widget_config projects (an allowlist).
 * Every widget_config key the widget reads must be on it, or a saved setting never
 * reaches visitors (2026-12-02: teaser timing saved in the Studio, ignored by the widget).
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('../../../supabase/migrations/', import.meta.url));
const latest = readdirSync(dir)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => readFileSync(dir + f, 'utf8'))
  .filter((sql) => /CREATE OR REPLACE FUNCTION get_public_widget_config/.test(sql))
  .pop() ?? '';

describe('public widget config allowlist', () => {
  it('projects every key the widget page reads', () => {
    for (const key of ['branding', 'greeting', 'peekMessage', 'peekCta', 'peekDelayMs', 'peekDurationMs', 'suggestedActions', 'features']) {
      expect(latest, key).toMatch(new RegExp(`'${key}',\\s*(?:COALESCE\\()?widget_config->'${key}'`));
    }
  });
});
