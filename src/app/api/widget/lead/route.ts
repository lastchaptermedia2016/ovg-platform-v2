/**
 * The widget's lead form.
 *
 * When an account has no conversations left, the widget shows a short form
 * (name, phone, message) in place of the AI, so the business still receives
 * the visitor's details. The details become a LEAD in tenant_appointments,
 * deduplicated by phone exactly like a lead captured in chat. No model is
 * called. Anonymous; rate limited per IP and per tenant.
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { getTenantBySlug } from '@/core/tenant/db';
import { clientIp } from '@/lib/security/ai-route-gate';
import { isAnonRateLimited } from '@/lib/rate-limit/tenant-rate-limit';
import { normalizeLeadPhone, upsertAppointmentLead } from '@/lib/booking/lead-dedup';
import { threadInitialIntent } from '@/lib/booking/visitor-lead';
import { CHAT_MESSAGE_MAX_CHARS } from '@/lib/security/public-ai-limits';

const LeadSchema = z.object({
  tenantId: z.string().trim().min(1),
  name: z.string().trim().min(1).max(120),
  phone: z.string().trim().min(1).max(40),
  message: z.string().trim().max(CHAT_MESSAGE_MAX_CHARS).nullish(),
  conversationId: z.string().uuid().nullish(),
});

export async function POST(request: NextRequest) {
  const parsed = LeadSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: 'Please give your name and phone number.' }, { status: 400 });
  }
  const { tenantId, name, phone, message, conversationId } = parsed.data;

  if (!normalizeLeadPhone(phone)) {
    return NextResponse.json({ error: 'Please check the phone number.' }, { status: 400 });
  }

  const tenant = await getTenantBySlug(tenantId, supabaseAdmin);
  if (!tenant || !tenant.is_active) {
    return NextResponse.json({ error: 'Unknown tenant' }, { status: 404 });
  }

  const limit = await isAnonRateLimited(tenant.id, clientIp(request), 'widget-lead');
  if (limit.limited) {
    return NextResponse.json({ error: 'Rate limited. Please try again later.' }, { status: 429 });
  }

  // The visitor's own words come first; otherwise what they first asked in
  // the chat that led here.
  const fallbackIntent = message?.trim() || 'Contact form';
  const initialIntent =
    message?.trim() || !conversationId
      ? fallbackIntent
      : await threadInitialIntent(tenant.id, conversationId, fallbackIntent);

  try {
    const { lead } = await upsertAppointmentLead({
      tenantId: tenant.id,
      clientName: name,
      clientPhone: phone,
      initialIntent,
    });
    return NextResponse.json({ success: true, lead });
  } catch (err) {
    console.error('[widget/lead] lead not saved:', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: 'Your details could not be sent. Please try again.' }, { status: 500 });
  }
}
