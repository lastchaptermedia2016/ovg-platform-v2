import { EmailSendError } from './errors';

const TAG_RE = /^[A-Za-z0-9_-]{1,256}$/;

/** Rejects tags a provider would refuse, before any network call is made. */
export function assertValidTags(provider: string, tags: readonly string[]): void {
  const invalid = tags.filter((tag) => !TAG_RE.test(tag));
  if (invalid.length > 0) {
    throw new EmailSendError(
      `Invalid email tag(s): ${invalid.map((t) => JSON.stringify(t)).join(', ')}. ` +
        'Use ASCII letters, digits, underscores and dashes, at most 256 characters.',
      { provider, status: null, providerCode: null },
    );
  }
}
