/**
 * Input caps and identifier rules for the shared voice and chat routes that
 * the public widget and the consoles call (/api/ai/speech, /api/ai/stt), and
 * the widget's own chat and lead routes (/api/widget/chat/process,
 * /api/widget/lead).
 *
 * One module so every route, test and the embed loader agree on the same
 * numbers. Each cap bounds what one request can cost on Groq or in storage.
 */

/**
 * Text-to-speech input, in characters. Groq's Orpheus model documents a
 * limit of 200 characters per request, so anything this route accepts is
 * already well above what upstream will synthesise; the cap only stops
 * oversized bodies from reaching the cache key, logs and Groq.
 */
export const SPEECH_TEXT_MAX_CHARS = 600;

/** Uploaded speech-to-text audio, in bytes (2 MB). */
export const AUDIO_UPLOAD_MAX_BYTES = 2 * 1024 * 1024;

/**
 * Allowance on top of the audio cap for the multipart envelope (boundaries,
 * field headers and the small text fields sent beside the file). Used only to
 * refuse a request by its Content-Length before the body is parsed.
 */
export const MULTIPART_OVERHEAD_BYTES = 64 * 1024;

/** One visitor chat message, in characters. */
export const CHAT_MESSAGE_MAX_CHARS = 1000;

/**
 * A tenant identifier as the public widget routes accept it: the text
 * `tenants.tenant_id` slug (see slugify) or the tenant's UUID. Letters,
 * digits, `_` and `-` only, starting with a letter or digit, at most 128
 * characters. Anything else can never match a tenant and is rejected before
 * it reaches a query, a cache key or generated script.
 */
const TENANT_IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

export function isValidTenantIdentifier(value: unknown): value is string {
  return typeof value === 'string' && TENANT_IDENTIFIER_PATTERN.test(value);
}
