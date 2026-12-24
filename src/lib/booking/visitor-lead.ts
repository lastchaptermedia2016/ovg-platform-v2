import { z } from 'zod';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { parseVisitorContact } from '@/lib/ai/conversational-voice';
import { upsertAppointmentLead, type UpsertLeadResult } from './lead-dedup';

const FirstMessageSchema = z.object({ message: z.string().nullable() });

/**
 * Lead capture for the public widget: a visitor's details become a LEAD row
 * in tenant_appointments (deduplicated by phone through upsertAppointmentLead).
 *
 * Two ways in: a chat message that carries a phone number (the widget chat
 * route), and the lead form the widget shows when the account has no
 * conversations left (the widget lead route).
 */

/**
 * The first thing the visitor said in a thread, used as the lead's intent.
 * Falls back to the given text when the thread has no earlier message.
 */
export async function threadInitialIntent(
  tenantInternalId: string,
  threadId: string,
  fallback: string,
): Promise<string> {
  const { data, error } = await supabaseAdmin
    .from('chat_messages')
    .select('message, created_at')
    .eq('tenant_id', tenantInternalId)
    .eq('conversation_id', threadId)
    .eq('role', 'visitor')
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) {
    console.error('[lead] first visitor message could not be read:', error.message);
    return fallback;
  }
  const row = FirstMessageSchema.safeParse(data);
  const message = row.success ? row.data.message : null;
  return message?.trim() ? message : fallback;
}

/**
 * Saves a lead when a chat message carries a phone number. Returns the lead,
 * or null when the message has no phone number. Throws when saving fails.
 */
export async function captureLeadFromMessage(input: {
  tenantInternalId: string;
  threadId: string;
  message: string;
}): Promise<UpsertLeadResult | null> {
  const contact = parseVisitorContact(input.message);
  if (!contact.phone) return null;
  const initialIntent = await threadInitialIntent(input.tenantInternalId, input.threadId, input.message.trim());
  const { lead } = await upsertAppointmentLead({
    tenantId: input.tenantInternalId,
    clientName: contact.name,
    clientPhone: contact.phone,
    initialIntent,
  });
  return lead;
}
