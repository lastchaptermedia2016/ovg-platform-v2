'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { BillingApiError, confirmPayment } from '@/lib/billing/client-api';

/**
 * Shows how a Paystack payment went. The server checks it with Paystack;
 * while Paystack is still processing, this asks again every few seconds.
 */

type View = 'checking' | 'paid' | 'refunded' | 'failed' | 'slow' | 'error';

const POLL_MS = 3000;
const MAX_TRIES = 20;

const MESSAGES: Record<View, { title: string; body: string }> = {
  checking: { title: 'Checking your payment…', body: 'This takes a few seconds.' },
  paid: { title: 'Payment received', body: 'Thank you. Your plan is updated.' },
  refunded: {
    title: 'This payment is being refunded',
    body: 'It was not needed (for example, it was already paid, or it was the small check that saves a new card). Paystack returns it to your card.',
  },
  failed: {
    title: "Your payment didn't go through",
    body: 'Nothing was charged. You can try again from your console.',
  },
  slow: {
    title: 'Still processing',
    body: 'Paystack is still processing your payment. Your console updates once it is done; you can close this page.',
  },
  error: { title: 'We could not check this payment', body: 'Open your console to see your plan.' },
};

export default function PaymentReturn({ reference }: { reference: string }) {
  const [view, setView] = useState<View>(reference ? 'checking' : 'error');
  const [detail, setDetail] = useState<string | null>(null);

  useEffect(() => {
    if (!reference) return;
    let cancelled = false;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const check = async () => {
      tries += 1;
      try {
        const { outcome } = await confirmPayment(reference);
        if (cancelled) return;
        if (outcome === 'applied' || outcome === 'already_applied') return setView('paid');
        if (outcome === 'refunded') return setView('refunded');
        if (outcome === 'failed') return setView('failed');
        if (outcome === 'pending' && tries < MAX_TRIES) {
          timer = setTimeout(check, POLL_MS);
          return;
        }
        setView(outcome === 'pending' ? 'slow' : 'error');
      } catch (err) {
        if (cancelled) return;
        setDetail(err instanceof BillingApiError ? err.message : null);
        setView('error');
      }
    };
    void check();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [reference]);

  const message = MESSAGES[view];
  return (
    <main className="mx-auto flex w-full max-w-lg flex-col gap-4 px-4 py-16">
      <section className="rounded-2xl border border-white/10 bg-slate-950/15 p-6 backdrop-blur-md">
        <h1 className="font-agrandir text-lg font-semibold text-zinc-100">{message.title}</h1>
        <p className="mt-2 text-sm text-zinc-300">{message.body}</p>
        {detail && <p className="mt-2 text-xs text-zinc-400">{detail}</p>}
        {view !== 'checking' && (
          <Link
            href="/client/dashboard"
            className="mt-4 inline-block rounded-lg border border-white/20 px-3 py-1.5 text-xs font-semibold text-zinc-100 transition hover:bg-white/10"
          >
            Back to your console
          </Link>
        )}
      </section>
    </main>
  );
}
