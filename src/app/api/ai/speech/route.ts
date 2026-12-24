import Groq from "groq-sdk";
import { z } from "zod";
import { resolveVoiceConfig } from '@/lib/ai/voice-config-resolver';
import { getTtsCache, getTtsCacheKey, setTtsCache } from '@/lib/ai/tts-cache';
import { repairWavHeader, wavDurationSeconds } from '@/lib/ai/wav-header';
import { gateAiRoute } from '@/lib/security/ai-route-gate';
import { checkVoiceAllowance, meterWidgetVoice } from '@/lib/billing/usage';
import { scheduleUsageAlert } from '@/lib/billing/usage-alerts';
import { SPEECH_TEXT_MAX_CHARS } from '@/lib/security/public-ai-limits';

export const dynamic = "force-dynamic"; // Prevents build-time API key errors

// ──────────────────────────── CORS ─────────────────────────────────────────
// TTS endpoint consumed by the consoles and by cross-origin widget embeds.
// CORS is not the security boundary: gateAiRoute (session, or active tenant
// plus rate limit) is. See src/lib/security/ai-route-gate.ts.
const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

function corsResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...CORS_HEADERS,
    },
  });
}

const DEFAULT_VOICE = "hannah";
/** The Groq model every speech request is synthesised with. */
const SYNTH_MODEL = 'canopylabs/orpheus-v1-english';
const DEFAULT_PROVIDER = "groq";
const TTS_MODEL = "orpheus-english";

/**
 * Maps legacy / ambiguous caller-supplied model ids to the canonical Groq TTS
 * model. The Reseller (Hannah) surface historically sent `orpheus-v1`, which is
 * not a valid Groq model id and triggered a 500 from upstream. Centralizing the
 * alias map here means no caller can break TTS by passing a bad model string.
 */
const LEGACY_MODEL_ALIASES: Record<string, string> = {
  "orpheus-v1": TTS_MODEL,
  "orpheus": TTS_MODEL,
  "canopylabs/orpheus-v1-english": TTS_MODEL,
};

/** Canonical Groq TTS models accepted by the upstream API. */
const KNOWN_TTS_MODELS = new Set<string>([
  TTS_MODEL,
  "canopylabs/orpheus-arabic-saudi",
  "playai-tts",
  "playai-tts-arabic",
]);

/**
 * Normalize an incoming `model` value to a valid Groq TTS model id.
 *
 * Resolution order:
 * 1. Empty / undefined → canonical default.
 * 2. Known alias (`orpheus-v1`, etc.) → canonical id.
 * 3. Already a known valid model → passed through unchanged.
 * 4. Anything else (unrecognized) → canonical default (fail-safe, never 500).
 */
function normalizeModel(model?: string): string {
  if (!model || !model.trim()) return TTS_MODEL;
  const trimmed = model.trim();
  if (LEGACY_MODEL_ALIASES[trimmed]) return LEGACY_MODEL_ALIASES[trimmed];
  if (KNOWN_TTS_MODELS.has(trimmed)) return trimmed;
  return TTS_MODEL;
}

/** Optional string field; callers sometimes send null for "not set". */
const optionalString = z
  .string()
  .nullish()
  .transform((value) => value ?? undefined);

const SpeechInputSchema = z.object({
  text: optionalString,
  voice: optionalString,
  model: optionalString,
  resellerSlug: optionalString,
  tenantId: optionalString,
  provider: optionalString,
  metadata: z
    .object({ resellerSlug: optionalString })
    .passthrough()
    .nullish()
    .transform((value) => value ?? undefined),
});

type SpeechInput = z.infer<typeof SpeechInputSchema>;

/**
 * Single source of truth for TTS across every surface (Client / Zeeder and
 * Reseller / Hannah). Generates Orpheus WAV audio from `text` using the
 * requested `voice` (defaulting to "hannah").
 *
 * Accepts either a JSON POST body or GET query parameters so non-JSON
 * consumers (e.g. <audio src="/api/ai/speech?text=...&voice=hannah">) work too.
 * The legacy `metadata.resellerSlug` / top-level `resellerSlug` fields are
 * preserved for backward compatibility with the existing Reseller callers.
 */
async function generateSpeech(input: SpeechInput): Promise<Response> {
  const text = input.text?.trim();
  if (!text) {
    return new Response(JSON.stringify({ error: "Text is required" }), {
      status: 400,
    });
  }

  const model = normalizeModel(input.model);
  const resolved = await resolveVoiceConfig({
    tenantId: input.tenantId,
    resellerSlug: input.resellerSlug ?? input.metadata?.resellerSlug,
  });

  const voice = input.voice || resolved.voiceId || DEFAULT_VOICE;
  const apiKey = resolved.apiKey || process.env.GROQ_API_KEY;
  const provider = resolved.provider || input.provider || DEFAULT_PROVIDER;
  const activeResellerSlug = input.resellerSlug ?? input.metadata?.resellerSlug;

  if (!apiKey) {
    console.error("[API] Speech generation failed: GROQ_API_KEY is not configured.");
    return new Response(JSON.stringify({ error: "Speech service unavailable" }), {
      status: 503,
    });
  }

  const cacheKey = getTtsCacheKey(text, voice, provider, activeResellerSlug);
  const cached = getTtsCache(cacheKey);
  if (cached) {
    // Repair defensively: buffers cached before the streaming-WAV fix carry
    // 0xFFFFFFFF RIFF sizes. repairWavHeader is a no-op on valid headers.
    const repaired = repairWavHeader(cached);
    return new Response(repaired as unknown as BodyInit, {
      headers: {
        "Content-Type": "audio/wav",
        "Content-Length": repaired.length.toString(),
        "Cache-Control": "public, max-age=3600",
        "X-TTS-Cache": "HIT",
      },
    });
  }

  try {
    const groq = new Groq({ apiKey });

    console.log('[API] TTS request:', { model, voice, textLength: text.length });

    const wav = await groq.audio.speech.create({
      model: SYNTH_MODEL,
      voice,
      response_format: "wav",
      input: text,
    });

    const buffer = repairWavHeader(Buffer.from(await wav.arrayBuffer()));
    setTtsCache(cacheKey, buffer);

    return new Response(buffer as unknown as BodyInit, {
      headers: {
        "Content-Type": "audio/wav",
        "Content-Length": buffer.length.toString(),
        "Cache-Control": "public, max-age=3600",
        "X-TTS-Cache": "MISS",
      },
    });
  } catch (error) {
    const status =
      typeof (error as { status?: number })?.status === "number"
        ? (error as { status: number }).status
        : 500;
    const message =
      error instanceof Error
        ? error.message
        : typeof error === "string"
          ? error
          : "Unknown speech generation error";
    console.error("[API] Speech generation failed:", { model, voice, message, status, error });
    return new Response(
      JSON.stringify({ error: "Speech generation failed", detail: message }),
      { status: status >= 400 && status < 600 ? status : 500 },
    );
  }
}

/**
 * Validate, then gate, then synthesise. Size is checked before the gate so an
 * oversized body costs no database round trip. Anonymous callers are scoped to
 * the tenant the gate resolved: its internal id drives the voice config and
 * any caller-supplied reseller slug is ignored.
 */
async function guardedSpeech(request: Request, input: SpeechInput): Promise<Response> {
  const text = input.text?.trim();
  if (!text) {
    return corsResponse({ error: "Text is required" }, 400);
  }
  if (text.length > SPEECH_TEXT_MAX_CHARS) {
    return corsResponse(
      { error: `Text must be ${SPEECH_TEXT_MAX_CHARS} characters or fewer` },
      400,
    );
  }

  const gate = await gateAiRoute(request, { scope: 'tts', tenantIdentifier: input.tenantId });
  if (!gate.ok) {
    return corsResponse({ error: gate.error }, gate.status);
  }

  if (gate.caller.kind !== 'anon') {
    const response = await generateSpeech({ ...input, text });
    const headers = new Headers(response.headers);
    headers.set('Access-Control-Allow-Origin', '*');
    return new Response(response.body, { status: response.status, headers });
  }

  // Widget visitors use the account's voice allowance. When it is used up the
  // widget turns its voice off ({ mode: 'voice_off' }); nothing is synthesised.
  const tenantInternalId = gate.caller.tenant.id;
  const voice = await checkVoiceAllowance(tenantInternalId);
  if (!voice.ok) {
    return corsResponse({ error: 'Voice is not available right now', mode: 'voice_off' }, 403);
  }

  const response = await generateSpeech({
    text,
    voice: input.voice,
    model: input.model,
    provider: input.provider,
    tenantId: tenantInternalId,
  });
  const headers = new Headers(response.headers);
  headers.set('Access-Control-Allow-Origin', '*');
  if (response.status !== 200) {
    return new Response(response.body, { status: response.status, headers });
  }

  // The visitor hears the audio whether it came from the cache or not, so its
  // playing time counts as voice seconds either way; characters sent to the
  // model are a cost only when it was synthesised.
  const audio = Buffer.from(await response.arrayBuffer());
  const seconds = wavDurationSeconds(audio);
  if (seconds === null) {
    console.error('[API] Speech audio has no readable WAV duration; voice seconds not counted');
  }
  const synthesised = response.headers.get('X-TTS-Cache') === 'MISS';
  const accountId = voice.accountId;
  const appOrigin = new URL(request.url).origin;
  await meterWidgetVoice({
    tenantId: tenantInternalId,
    accountId,
    seconds: seconds ?? 0,
    cost: { model: synthesised ? SYNTH_MODEL : null, ttsCharacters: synthesised ? text.length : null },
    onAlert: (alert) => {
      if (accountId) scheduleUsageAlert({ accountId, metric: 'voice_second', alert, appOrigin });
    },
  });
  return new Response(new Uint8Array(audio), { status: 200, headers });
}

export async function OPTIONS(): Promise<Response> {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function POST(req: Request) {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return corsResponse({ error: "Invalid JSON body" }, 400);
  }
  const parsed = SpeechInputSchema.safeParse(raw);
  if (!parsed.success) {
    return corsResponse({ error: "Invalid request body" }, 400);
  }
  return guardedSpeech(req, parsed.data);
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const input: SpeechInput = {
    text: url.searchParams.get("text") ?? undefined,
    voice: url.searchParams.get("voice") ?? undefined,
    model: url.searchParams.get("model") ?? undefined,
    resellerSlug: url.searchParams.get("resellerSlug") ?? undefined,
    tenantId: url.searchParams.get("tenantId") ?? undefined,
  };
  return guardedSpeech(req, input);
}
