// Guard: server-only database functions are called with the service role.
//
// These SECURITY DEFINER functions trust their caller, so the database lets
// only service_role execute them (migration 20261223000000). A call through a
// signed-in user's client would fail with "permission denied" at runtime, so
// every call site must use supabaseAdmin, after its own access check.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const SRC = join(process.cwd(), 'src');

const SERVER_ONLY = [
  'update_tenant_config_with_greeting',
  'sync_reseller_branding',
  'reserve_booking_slot',
  'cleanup_expired_visitor_memories',
  'check_rate_limit',
  'record_widget_sighting',
];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return name === 'node_modules' || name === '__tests__' ? [] : sourceFiles(path);
    }
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe('server-only database functions', () => {
  it('are only called through the service-role client', () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(SRC)) {
      const source = readFileSync(file, 'utf8');
      for (const fn of SERVER_ONLY) {
        const calls = [...source.matchAll(new RegExp(`(\\w+)\\s*\\.rpc\\(\\s*['"]${fn}['"]`, 'g'))];
        for (const call of calls) {
          if (call[1] !== 'supabaseAdmin') offenders.push(`${relative(SRC, file)}: ${call[1]}.rpc('${fn}')`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('are never called from browser code', () => {
    const offenders = sourceFiles(SRC)
      .filter((file) => /^\s*['"]use client['"]/.test(readFileSync(file, 'utf8')))
      .filter((file) => {
        const source = readFileSync(file, 'utf8');
        return SERVER_ONLY.some((fn) => source.includes(`'${fn}'`) || source.includes(`"${fn}"`));
      })
      .map((file) => relative(SRC, file));
    expect(offenders).toEqual([]);
  });
});
