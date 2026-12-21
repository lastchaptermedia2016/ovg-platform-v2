import { NextRequest } from "next/server";
import { z } from "zod";
import { processUserMessage } from "@/core/widget/chat/process-user-message";
import {
  describeTenantPromptProfileFailure,
  loadTenantPromptProfile,
} from "@/core/tenant/prompt-profile";
import { getTenantBySlug } from "@/core/tenant/db";
import { getTenantKnowledgeContext, type KnowledgeItem } from "@/lib/reseller/tenant-knowledge-engine";
import { supabaseAdmin } from "@/lib/supabase/admin";
import type { KnowledgeEntry } from "@/lib/ai/system-prompt-builder";
import { gateAiRoute } from "@/lib/security/ai-route-gate";
import { CHAT_MESSAGE_MAX_CHARS, isValidTenantIdentifier } from "@/lib/security/public-ai-limits";

const VoiceChatInputSchema = z.object({
  message: z.string(),
  tenantId: z.string().nullish(),
});

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export async function POST(request: NextRequest) {
  try {
    let raw: unknown;
    try {
      raw = await request.json();
    } catch {
      return json({ error: "Invalid JSON body" }, 400);
    }
    const parsed = VoiceChatInputSchema.safeParse(raw);
    if (!parsed.success || !parsed.data.message.trim()) {
      return json({ error: "Message is required" }, 400);
    }
    const message = parsed.data.message.trim();
    if (message.length > CHAT_MESSAGE_MAX_CHARS) {
      return json({ error: `Message must be ${CHAT_MESSAGE_MAX_CHARS} characters or fewer` }, 400);
    }
    const suppliedTenantId = parsed.data.tenantId ?? undefined;

    const gate = await gateAiRoute(request, {
      scope: "chat-voice",
      tenantIdentifier: suppliedTenantId,
    });
    if (!gate.ok) {
      return json({ error: gate.error }, gate.status);
    }

    // This route always answers as one tenant. Anonymous callers get the
    // tenant the gate resolved; signed-in callers must name one too (there is
    // no default tenant).
    let tenant = gate.caller.kind === "anon" ? gate.caller.tenant : null;
    if (!tenant) {
      if (!isValidTenantIdentifier(suppliedTenantId)) {
        return json({ error: "Tenant ID is required" }, 400);
      }
      tenant = await getTenantBySlug(suppliedTenantId, supabaseAdmin);
      if (!tenant) {
        return json({ error: "Unknown tenant" }, 404);
      }
    }

    // The reply is built from the tenant's prompt profile. A failed lookup is
    // reported, never answered with a nameless generic prompt.
    const profileResult = await loadTenantPromptProfile(supabaseAdmin, tenant.id);
    if (!profileResult.ok) {
      console.error(
        "[chat/voice] tenant prompt profile unavailable:",
        describeTenantPromptProfileFailure(profileResult),
      );
      return json({ success: false, message: "Assistant is unavailable right now" }, 503);
    }

    // Fetch knowledge entries for the widget surface (keyed on the internal id,
    // as tenant_knowledge.tenant_id is).
    let knowledgeEntries: KnowledgeEntry[] = [];
    try {
      const { items: kbItems, error: kbError } = await getTenantKnowledgeContext(
        tenant.id,
        supabaseAdmin
      );

      if (!kbError && kbItems && kbItems.length > 0) {
        knowledgeEntries = kbItems.map((item: KnowledgeItem): KnowledgeEntry => ({
          title: item.title,
          content: item.content,
          category: item.category ?? null,
        }));
      }
    } catch {
      // Knowledge base is optional; continue without it
      knowledgeEntries = [];
    }

    let fullText = "";
    let audioBase64 = "";
    let voiceUsed: string | null = null;

    for await (const chunk of processUserMessage(
      message,
      profileResult.profile,
      knowledgeEntries
    )) {
      if (chunk.type === "text") {
        fullText += chunk.content;
      }
      if (chunk.type === "audio") {
        audioBase64 = chunk.audioBase64;
        voiceUsed = chunk.voice;
      }
      if (chunk.type === "error") {
        return json({ success: false, message: chunk.message }, 500);
      }
    }

    return json(
      {
        success: true,
        text: fullText,
        response: fullText,
        audioBase64: audioBase64,
        voiceUsed: voiceUsed,
      },
      200,
    );
  } catch {
    return json({ success: false, message: "Failed to process request" }, 500);
  }
}
