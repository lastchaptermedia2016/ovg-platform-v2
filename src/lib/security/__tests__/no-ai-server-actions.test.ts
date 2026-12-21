// Guard: no "use server" module may reach the AI.
//
// Every export of a "use server" module is a server action: a public POST
// endpoint any browser can invoke by its action id, outside the route gates
// and rate limits in front of the model. AI work must stay behind a gated
// route (see ai-route-gate.ts), so a server action file must not import a
// module that calls Groq.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const SRC = join(process.cwd(), 'src');

const AI_IMPORTS = [
  /from\s+['"]groq-sdk['"]/,
  /from\s+['"]@\/lib\/ai\/config['"]/,
  /from\s+['"]@\/lib\/groq(\/[^'"]*)?['"]/,
  /from\s+['"]@\/core\/widget\/groq\/[^'"]+['"]/,
  /from\s+['"]@\/core\/widget\/chat\/[^'"]+['"]/,
  /from\s+['"]@\/lib\/ai\/(memory-service|apply-vibe|voice-config-resolver)['"]/,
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

/** True when the file's first statement is the "use server" directive. */
function isServerActionModule(source: string): boolean {
  const withoutComments = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  return /^\s*['"]use server['"]\s*;?/.test(withoutComments);
}

describe('server actions and the AI', () => {
  it('no "use server" module imports a module that calls the model', () => {
    const offenders = sourceFiles(SRC)
      .filter((file) => {
        const source = readFileSync(file, 'utf8');
        return isServerActionModule(source) && AI_IMPORTS.some((pattern) => pattern.test(source));
      })
      .map((file) => relative(SRC, file));
    expect(offenders).toEqual([]);
  });

  it('the voice reply pipeline is library code, not a server action', () => {
    const source = readFileSync(join(SRC, 'core/widget/chat/process-user-message.ts'), 'utf8');
    expect(isServerActionModule(source)).toBe(false);
  });
});
