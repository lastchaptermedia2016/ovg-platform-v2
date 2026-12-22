// Guard: no public route may read or purge visitor memories.
//
// Visitor memories hold a visitor's name, company and preferences, keyed by a
// phone number or email anyone could type. The public
// /api/client/visitor-memories route handed them to whoever knew a tenant id,
// so it was removed. Any route that touches them now must be on the allowlist
// below and keep its access check.
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const SRC = join(process.cwd(), 'src');
const API = join(SRC, 'app/api');

const TOUCHES_VISITOR_MEMORIES = /visitor_memories|cleanup_expired_visitor_memories|getVisitorMemories/;

/** Route (relative to src/app/api) → the access check it must keep. */
const ALLOWED_ROUTES: Record<string, string> = {
  'chat/conversations/route.ts': 'userCanAccessTenant(',
  'client/process-command/route.ts': 'getVisitorMemories(persistCtx.tenantId',
  'cron/cleanup-memories/route.ts': 'process.env.CRON_SECRET',
};

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return name === 'node_modules' || name === '__tests__' ? [] : routeFiles(path);
    }
    return name === 'route.ts' ? [path] : [];
  });
}

describe('visitor memories and public routes', () => {
  it('the public visitor-memories route is gone', () => {
    expect(existsSync(join(API, 'client/visitor-memories'))).toBe(false);
  });

  it('the chat widget no longer references it', () => {
    const source = readFileSync(join(SRC, 'components/widget/ChatWidget.tsx'), 'utf8');
    expect(source).not.toContain('visitor-memories');
  });

  it('only allowlisted routes touch visitor memories', () => {
    const routes = routeFiles(API)
      .filter((file) => TOUCHES_VISITOR_MEMORIES.test(readFileSync(file, 'utf8')))
      .map((file) => relative(API, file).replace(/\\/g, '/'))
      .sort();
    expect(routes).toEqual(Object.keys(ALLOWED_ROUTES).sort());
  });

  it.each(Object.entries(ALLOWED_ROUTES))('%s keeps its access check', (route, check) => {
    expect(readFileSync(join(API, route), 'utf8')).toContain(check);
  });
});
