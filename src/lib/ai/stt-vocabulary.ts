import { assistantName, brandName } from '@/config/platform-brand';

/**
 * Whisper vocabulary priming for the shared STT path (`/api/ai/stt`).
 *
 * The tenant's own name comes first (voice test 2026-12-08: "Levers & Locks" was heard as "ebils and locks",
 * "LeaVos"): as spelled and, with "&", as said ("Levers and Locks"). Then the platform's own words.
 *
 * Groq's Whisper exposes the `prompt` field as its decoder-biasing surface.
 * Whisper seeds its decoder
 * with the prompt as an in-context prior, so listing our real brand spellings
 * and product vocabulary here shifts next-token attention away from generic
 * en-US dictionary defaults that would otherwise warp a custom name such as a
 * tenant's brand, or "Supabase" → "super base".
 *
 * Two vocabularies are merged because this endpoint is shared:
 *   - Platform + chat-widget surface (public embed via `useAnonVoice`).
 *   - Reseller / voice-driven client-creation fields (via `use-voice-command`
 *     and `UniversalCommandModal`).
 *
 * Kept well under Groq's ~224-token prompt ceiling so the bias is never silently
 * truncated.
 */
/**
 * The platform's own spoken words. The brand and assistant names come from
 * the platform brand file, so a rename changes what Whisper is primed with.
 */
export const PLATFORM_VOCABULARY: readonly string[] = [
  // Platform anchors (chat-widget surface).
  assistantName(),
  brandName(),
  'chat widget',
  'AI assistant',
  'push-to-talk',
  'PTT',
  'Supabase',
  'Next.js',
  // Reseller / voice-driven client-creation field vocabulary (shared endpoint).
  'client name',
  'industry',
  'email',
  'website',
];

/** The longest tenant name kept, so the prompt stays well within Whisper's ~224-token prompt ceiling. */
const NAME_MAX = 80;

/** Whisper's vocabulary prompt: the tenant's name (as spelled and as said), then the platform's words. */
export function sttVocabularyPrompt(tenantName: string | null | undefined): string {
  const name = String(tenantName ?? '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
  const said = name.includes('&') ? name.replace(/\s*&\s*/g, ' and ') : '';
  return [name, said, ...PLATFORM_VOCABULARY].filter(Boolean).join(', ');
}
