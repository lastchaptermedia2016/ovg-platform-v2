/**
 * Keeps a post-sign-in redirect on this site.
 *
 * Only a path on the same origin is allowed: it must start with a single "/"
 * and must not start with "//" or "/\" (browsers read both as another host).
 * Anything else, including absolute URLs, falls back.
 */
export function safeNextPath(value: string | null | undefined, fallback: string): string {
  if (!value) return fallback;
  if (!value.startsWith('/')) return fallback;
  if (value.startsWith('//') || value.startsWith('/\\')) return fallback;
  // Control characters (tabs, newlines) are stripped by URL parsers and can
  // turn "/\t/evil.com" into "//evil.com".
  if (/[\u0000-\u001f\u007f]/.test(value)) return fallback;
  return value;
}
