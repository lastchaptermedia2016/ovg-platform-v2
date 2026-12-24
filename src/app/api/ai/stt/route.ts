import Groq, { toFile } from "groq-sdk";
import { resolveVoiceConfig } from '@/lib/ai/voice-config-resolver';

import { sttVocabularyPrompt } from '@/lib/ai/stt-vocabulary';
import { gateAiRoute } from '@/lib/security/ai-route-gate';
import { checkVoiceAllowance, meterWidgetVoice, type VoiceAllowance } from '@/lib/billing/usage';
import { scheduleUsageAlert } from '@/lib/billing/usage-alerts';
import { transcriptionSeconds } from '@/lib/ai/transcription';
import {
  AUDIO_UPLOAD_MAX_BYTES,
  MULTIPART_OVERHEAD_BYTES,
} from '@/lib/security/public-ai-limits';

export const dynamic = 'force-dynamic';

interface GroqError {
  status?: number;
  message?: string;
  code?: string;
  name?: string;
  stack?: string;
}

function jsonResponse(
  body: unknown,
  status: number,
  extraHeaders?: Record<string, string>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...(extraHeaders ?? {}),
    },
  });
}

function safeStatus(raw: unknown, fallback = 500): number {
  return typeof raw === 'number' && raw >= 400 && raw < 600 ? raw : fallback;
}

function extractGroqError(rawMessage: string): { message: string; type: string | null } {
  const match = rawMessage.match(/^\d+\s+(\{[\s\S]*\})$/);
  if (!match) {
    return { message: rawMessage, type: null };
  }

  try {
    const parsed = JSON.parse(match[1]) as {
      error?: { message?: string; type?: string };
    };
    const innerMessage = parsed.error?.message;
    if (typeof innerMessage === 'string' && innerMessage.length > 0) {
      return {
        message: innerMessage,
        type: parsed.error?.type ?? null,
      };
    }
  } catch {
    // JSON parse failed — fall through to raw message
  }

  return { message: rawMessage, type: null };
}

const STT_MODEL = "whisper-large-v3-turbo";

export async function POST(req: Request) {
  if (!process.env.GROQ_API_KEY) {
    console.error('[STT] ❌ GROQ_API_KEY is not configured');
    return jsonResponse(
      { error: 'STT service is not configured: missing GROQ_API_KEY' },
      500
    );
  }

  // Refuse an oversized upload by its declared length before buffering it.
  const declaredLength = Number(req.headers.get('content-length'));
  if (
    Number.isFinite(declaredLength) &&
    declaredLength > AUDIO_UPLOAD_MAX_BYTES + MULTIPART_OVERHEAD_BYTES
  ) {
    return jsonResponse({ error: 'Audio upload is too large' }, 400);
  }

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch (parseErr: unknown) {
    const message = parseErr instanceof Error ? parseErr.message : 'Failed to parse multipart payload';
    console.error('[STT] ❌ Multipart parse error:', message);
    return jsonResponse({ error: `Malformed audio upload: ${message}` }, 400);
  }

  const rawFile = formData.get("file");
  const file = rawFile instanceof File ? rawFile : null;
  const rawTenantId = formData.get("tenantId");
  const tenantId = typeof rawTenantId === "string" && rawTenantId.length > 0 ? rawTenantId : null;

  console.log('[STT] Received file:', {
    name: file?.name,
    type: file?.type,
    size: file?.size,
  });

  if (!file) {
    console.error('[STT] ❌ No file received in form payload');
    return jsonResponse({ error: 'No audio file received' }, 400);
  }

  if (file.size > AUDIO_UPLOAD_MAX_BYTES) {
    console.warn('[STT] ⚠️ Oversized recording rejected:', { size: file.size });
    return jsonResponse({ error: 'Audio upload is too large' }, 400);
  }

  if (file.size < 12000) {
    console.warn('[STT] ⚠️ Micro-recording rejected:', {
      name: file.name,
      type: file.type,
      size: file.size,
    });
    return jsonResponse(
      {
        error: 'Recording too short',
        message: 'Audio chunk contains no decodable voice data. Please hold the button down to speak your command.',
      },
      422
    );
  }

  const gate = await gateAiRoute(req, { scope: 'stt', tenantIdentifier: tenantId });
  if (!gate.ok) {
    return jsonResponse({ error: gate.error }, gate.status);
  }

  // Widget visitors use the account's voice allowance. When it is used up the
  // widget hides its microphone ({ mode: 'voice_off' }); Whisper is not called.
  // Signed-in console users are not metered.
  let voice: VoiceAllowance | null = null;
  if (gate.caller.kind === 'anon') {
    voice = await checkVoiceAllowance(gate.caller.tenant.id);
    if (!voice.ok) {
      return jsonResponse({ error: 'Voice is not available right now', mode: 'voice_off' }, 403);
    }
  }

  const rawResellerSlug = formData.get("resellerSlug");
  const resellerSlug = typeof rawResellerSlug === "string" && rawResellerSlug.length > 0 ? rawResellerSlug : null;

  // Anonymous callers are scoped to the tenant the gate resolved (internal id);
  // signed-in callers keep the tenant and reseller they named, as before.
  const resolved = await resolveVoiceConfig(
    gate.caller.kind === 'anon'
      ? { tenantId: gate.caller.tenant.id }
      : {
          tenantId: tenantId || undefined,
          resellerSlug: resellerSlug || undefined,
        },
  );

  const groqApiKey = resolved.apiKey || process.env.GROQ_API_KEY;

  if (!groqApiKey) {
    console.error('[STT] ❌ GROQ_API_KEY is not configured');
    return jsonResponse(
      { error: 'STT service is not configured: missing GROQ_API_KEY' },
      500
    );
  }

  try {
    const arrayBuffer = await file.arrayBuffer();

    console.log('[STT] ArrayBuffer size:', arrayBuffer.byteLength);

    const uploadable = await toFile(
      new Blob([arrayBuffer], { type: file.type }),
      file.name,
      { type: file.type }
    );

    const groq = new Groq({ apiKey: groqApiKey });

    const transcription = await groq.audio.transcriptions.create({
      file: uploadable,
      model: STT_MODEL,
      prompt: sttVocabularyPrompt(resolved.tenantName),
      // verbose_json carries the audio's duration, which is what a widget
      // visitor's voice seconds are counted from.
      response_format: "verbose_json",
      // temperature 0.0 = greedy decoding: the single most-likely token each
      // step. Any >0 introduces sampling randomness, which on quiet/trailing
      // audio chunks makes Whisper hallucinate filler or foreign characters.
      temperature: 0.0,
      // Pin the decoder to English so it never drifts into another script
      // (a common source of stray non-Latin glyphs in the transcript).
      language: "en",
    });

    if (gate.caller.kind === 'anon' && voice?.ok) {
      const tenantInternalId = gate.caller.tenant.id;
      const seconds = transcriptionSeconds(transcription);
      if (seconds === null) {
        console.error('[STT] Whisper returned no duration; voice seconds not counted');
      }
      const accountId = voice.accountId;
      const appOrigin = new URL(req.url).origin;
      await meterWidgetVoice({
        tenantId: tenantInternalId,
        accountId,
        seconds: seconds ?? 0,
        cost: { model: STT_MODEL, sttSeconds: seconds },
        onAlert: (alert) => {
          if (accountId) scheduleUsageAlert({ accountId, metric: 'voice_second', alert, appOrigin });
        },
      });
    }

    return jsonResponse(
      { text: transcription.text },
      200,
      { 'X-Streaming-Response': 'true' }
    );
  } catch (error: unknown) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    const groqError = error as GroqError;
    const status = safeStatus(groqError.status, 500);

    const extracted = extractGroqError(errorMessage);

    console.error('❌ [STT Error]:', {
      rawMessage: errorMessage,
      extractedMessage: extracted.message,
      extractedType: extracted.type,
      status: groqError.status,
      code: groqError.code,
      name: groqError.name,
      stack: groqError.stack,
    });

    return jsonResponse(
      {
        error: extracted.message,
        type: extracted.type,
        status: groqError.status ?? null,
      },
      status
    );
  }
}
