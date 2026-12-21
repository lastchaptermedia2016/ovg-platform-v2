/**
 * One voice-widget turn: stream the model's reply text, then synthesise it.
 *
 * Server-only library code, deliberately NOT a "use server" module. A server
 * action is a public POST endpoint that any browser can invoke with its action
 * id, which would skip the access gate and rate limits in front of the AI. The
 * only entry point is /api/chat/voice, which gates the caller and resolves the
 * tenant before calling this function.
 *
 * The caller passes the tenant's prompt profile (see loadTenantPromptProfile)
 * instead of an identifier, so this function cannot be reached without a
 * tenant that a gated route has already resolved.
 */

import { groq } from '@/lib/ai/config';
import { buildSystemPrompt, type KnowledgeEntry } from '@/lib/ai/system-prompt-builder';
import type { TenantPromptProfile } from '@/core/tenant/prompt-profile';

/** Orpheus voice used when the tenant has no voice_id set. */
export const DEFAULT_TTS_VOICE = 'hannah';

export type StreamChunk =
  | { type: 'text'; content: string }
  | { type: 'audio'; audioBase64: string; format: 'wav'; voice: string }
  | { type: 'error'; message: string };

export async function* processUserMessage(
  userMessage: string,
  tenant: TenantPromptProfile,
  knowledgeEntries: KnowledgeEntry[] = [],
): AsyncGenerator<StreamChunk> {
  try {
    const systemPrompt = buildSystemPrompt(tenant, {}, {}, 'public', knowledgeEntries);

    const completion = await groq.completions.create({
      model: 'openai/gpt-oss-20b',
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userMessage },
      ],
      temperature: 0.7,
      max_tokens: 900,
      stream: true,
    });

    let fullText = '';
    for await (const chunk of completion) {
      const content = chunk.choices[0]?.delta?.content || '';
      if (content) {
        fullText += content;
        yield { type: 'text', content } as const;
      }
    }

    if (fullText.trim().length > 0) {
      const voice = tenant.voice_id || DEFAULT_TTS_VOICE;
      try {
        const audioResponse = await groq.audio.speech.create({
          model: 'orpheus-english',
          voice,
          input: fullText,
          response_format: 'wav',
        });

        const audioBuffer = Buffer.from(await audioResponse.arrayBuffer());
        yield { type: 'audio', audioBase64: audioBuffer.toString('base64'), format: 'wav', voice } as const;
      } catch {
        // The text reply was delivered; audio is optional.
      }
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Internal error occurred';
    yield { type: 'error', message };
  }
}
