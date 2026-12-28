'use client';

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { z } from 'zod';
import {
  BillingApiError,
  formatDay,
  formatPrice,
  getBillingState,
  postBilling,
  type BillingCardState,
  type BillingPackOption,
  type BillingPlanOption,
} from '@/lib/billing/client-api';
import { countryOptions } from '@/lib/selfserve/countries';
import { PLAN_USAGE_NOTE, assistantsAndWebsitesLine } from '@/config/widget-plans';

/**
 * "Your plan": choose a plan and pay at Paystack's checkout, see when it
 * renews, change plan, cancel, update the card, pay an overdue plan and buy
 * top-up packs. Until the first payment the owner can also correct the
 * billing country chosen at onboarding, which sets the currency. Every amount comes from the server; every money action asks
 * for a second click that names the amount first.
 */

type Load =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; state: BillingCardState };

/**
 * What the card says when the plan can't be loaded. Fixed wording by HTTP
 * status, so a server message is never shown as it is.
 */
function loadErrorMessage(err: unknown): string {
  const status = err instanceof BillingApiError ? err.status : 0;
  if (status === 401) return 'Your session has ended. Please sign in again to see this plan.';
  if (status === 403 || status === 404) return "This plan isn't available to your sign-in.";
  return 'We could not load this plan. Please reload the page.';
}

/** An action waiting for its second click. */
interface Pending {
  label: string;
  detail: string;
  run: () => Promise<void>;
}

const RedirectSchema = z.union([
  z.object({ mode: z.literal('redirect'), url: z.string().url() }),
  z.object({ mode: z.literal('waitlist') }),
]);
const ChangeSchema = z.object({ action: z.string(), effective_at: z.string().optional() });
const CancelSchema = z.object({ status: z.string(), ends_at: z.string().optional() });
const PackSchema = z.object({ status: z.string() });
const CountrySchema = z.object({ country: z.string(), currency: z.string() });

const button =
  'rounded-lg border border-white/20 px-3 py-1.5 text-xs font-semibold text-zinc-100 transition hover:bg-white/10 disabled:opacity-50';
const primary =
  'rounded-lg bg-lc-accent px-3 py-1.5 text-xs font-semibold text-lc-on-accent transition hover:opacity-90 disabled:opacity-50';

function planLine(plan: BillingPlanOption, currency: string | null): string {
  const parts = [
    `${plan.conversations.toLocaleString()} conversations`,
    plan.voiceMinutes > 0 ? `${plan.voiceMinutes.toLocaleString()} voice minutes` : null,
    assistantsAndWebsitesLine(plan),
  ].filter(Boolean);
  return `${formatPrice(plan.amountMinor, currency)} a month · ${parts.join(' · ')}`;
}

export default function PlanCard({ tenantId }: { tenantId: string }) {
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [choosing, setChoosing] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const state = await getBillingState(tenantId);
      setLoad({ kind: 'ready', state });
    } catch (err) {
      setLoad({ kind: 'error', message: loadErrorMessage(err) });
    }
  }, [tenantId]);

  useEffect(() => {
    if (!tenantId) return;
    let cancelled = false;
    getBillingState(tenantId)
      .then((state) => {
        if (!cancelled) setLoad({ kind: 'ready', state });
      })
      .catch((err: unknown) => {
        if (!cancelled) setLoad({ kind: 'error', message: loadErrorMessage(err) });
      });
    return () => {
      cancelled = true;
    };
  }, [tenantId]);

  const act = async (run: () => Promise<void>) => {
    setBusy(true);
    setNotice(null);
    try {
      await run();
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof BillingApiError ? err.message : 'Something went wrong. Please try again.',
      });
    } finally {
      setBusy(false);
      setPending(null);
    }
  };

  const toCheckout = async (path: string, body: Record<string, unknown>) => {
    const { data } = await postBilling(path, { tenantId, ...body }, RedirectSchema);
    if (data.mode === 'waitlist') {
      setNotice({
        tone: 'error',
        text: 'Card payments are not open for your country yet. Your assistant stays in preview until they are.',
      });
      return;
    }
    window.location.assign(data.url);
  };

  if (load.kind === 'loading') {
    return <Shell><p className="mt-3 text-xs text-zinc-400">Loading your plan…</p></Shell>;
  }
  if (load.kind === 'error') {
    return <Shell><p className="mt-3 text-xs text-red-400">{load.message}</p></Shell>;
  }

  const s = load.state;
  if (s.view === 'managed') {
    const provider = s.providerName ?? 'your provider';
    return (
      <Shell>
        <p className="mt-3 text-sm text-zinc-300">
          {s.viewer === 'staff'
            ? `This client's plan is managed by ${provider}, so there is nothing for the client to choose or pay here.`
            : `Your plan is looked after by ${provider}.`}
        </p>
      </Shell>
    );
  }

  const sub = s.subscription;
  const currentPlan = s.plans.find((p) => p.key === (sub?.plan_key ?? s.planKey)) ?? null;
  const scheduled = sub?.scheduled_plan_key ? s.plans.find((p) => p.key === sub.scheduled_plan_key) : null;
  const card = s.card.saved && s.card.last4 ? `${s.card.brand ?? 'Card'} ending in ${s.card.last4}` : null;
  const hasPlan = s.status === 'active' || s.status === 'ending' || s.status === 'past_due' || s.status === 'suspended';
  const owner = s.isOwner;

  const choosePlan = (plan: BillingPlanOption) =>
    setPending({
      label: `Pay ${formatPrice(plan.amountMinor, s.currency)}`,
      detail: `You'll pay ${formatPrice(plan.amountMinor, s.currency)} for the ${plan.name} plan on Paystack's secure page. It renews monthly on the same date until you cancel.`,
      run: () => toCheckout('checkout', { plan: plan.key }),
    });

  const changePlan = (plan: BillingPlanOption) => {
    const dearer = (plan.amountMinor ?? 0) > (sub?.amount_minor ?? 0);
    setPending({
      label: dearer ? `Upgrade to ${plan.name}` : `Move to ${plan.name}`,
      detail: dearer
        ? `${plan.name} starts now. Your ${card ?? 'saved card'} pays the difference for the rest of this billing month, then ${formatPrice(plan.amountMinor, s.currency)} a month.`
        : `${plan.name} starts on ${formatDay(sub?.current_period_end ?? null)}, at ${formatPrice(plan.amountMinor, s.currency)} a month.`,
      run: async () => {
        const { status, data } = await postBilling('change-plan', { tenantId, plan: plan.key }, ChangeSchema);
        setChoosing(false);
        setNotice({
          tone: 'ok',
          text:
            status === 202
              ? 'Your payment is being processed. Your plan updates in a minute or two.'
              : data.action === 'scheduled'
                ? `${plan.name} starts on ${formatDay(data.effective_at ?? null)}.`
                : data.action === 'unchanged'
                  ? 'You stay on your current plan.'
                  : `You're now on ${plan.name}.`,
        });
        await refresh();
      },
    });
  };

  const buyPack = (pack: BillingPackOption) =>
    setPending({
      label: `Pay ${formatPrice(pack.amountMinor, s.currency)}`,
      detail: `Charge ${formatPrice(pack.amountMinor, s.currency)} to your ${card ?? 'saved card'} for ${pack.name}. It can be used for ${Math.round(pack.validityDays / 30)} months.`,
      run: async () => {
        const { status } = await postBilling('packs', { tenantId, pack: pack.key }, PackSchema);
        setNotice({
          tone: 'ok',
          text: status === 202 ? 'Your payment is being processed. The pack shows in a minute or two.' : `${pack.name} added.`,
        });
        await refresh();
      },
    });

  const setCancel = (cancel: boolean) =>
    setPending({
      label: cancel ? 'Cancel plan' : 'Keep my plan',
      detail: cancel
        ? `Your assistant stays live until ${formatDay(sub?.current_period_end ?? null)}, then goes offline. Nothing more is charged.`
        : `Your plan carries on and renews on ${formatDay(sub?.current_period_end ?? null)}.`,
      run: async () => {
        await postBilling('cancel', { tenantId, cancel }, CancelSchema);
        await refresh();
      },
    });

  return (
    <Shell>
      {/* Status */}
      <div className="mt-3 space-y-1 text-sm text-zinc-300">
        {(s.status === 'unpaid' || s.status === 'ended') && (
          <p className="font-semibold text-amber-300">
            {s.status === 'ended' ? 'Your plan has ended. Choose a plan to go live again.' : 'Choose a plan to go live.'}
          </p>
        )}
        {hasPlan && currentPlan && (
          <p>
            <span className="font-semibold text-zinc-100">{currentPlan.name}</span>
            {sub && ` · ${formatPrice(sub.amount_minor, sub.currency)} a month`}
          </p>
        )}
        {s.status === 'active' && sub && <p className="text-xs text-zinc-400">Renews on {formatDay(sub.current_period_end)}.</p>}
        {s.status === 'active' && scheduled && sub && (
          <p className="text-xs text-zinc-400">Moves to {scheduled.name} on {formatDay(sub.current_period_end)}.</p>
        )}
        {s.status === 'ending' && sub && (
          <p className="text-xs text-amber-300">Cancelled. Your assistant stays live until {formatDay(sub.current_period_end)}.</p>
        )}
        {s.status === 'past_due' && sub && (
          <p className="text-xs text-amber-300">
            Your last payment didn&apos;t go through.
            {sub.next_retry_at && ` We'll try your card again on ${formatDay(sub.next_retry_at)}.`}
            {sub.grace_until && ` Your assistant stays live until ${formatDay(sub.grace_until)}.`}
          </p>
        )}
        {s.status === 'suspended' && (
          <p className="text-xs text-red-400">
            Your assistant is offline because a payment is overdue. Pay now to go live again.
            {s.suspendedEndsAt && ` Unpaid, the plan ends on ${formatDay(s.suspendedEndsAt)}.`}
          </p>
        )}
        {hasPlan && card && <p className="text-xs text-zinc-400">Paying with {card}{s.card.exp ? `, expires ${s.card.exp}` : ''}.</p>}
      </div>

      {owner && s.countryEditable && !pending && (
        <BillingCountry
          countryCode={s.countryCode}
          disabled={busy}
          onSave={(country) =>
            act(async () => {
              await postBilling('country', { tenantId, country }, CountrySchema);
              await refresh();
            })
          }
        />
      )}

      {!owner && (
        <p className="mt-3 text-xs text-zinc-400">
          {s.viewer === 'staff'
            ? "This is the client's own plan. Only the client's account owner can change it."
            : 'Only the account owner can change the plan.'}
        </p>
      )}

      {notice && (
        <p className={`mt-3 text-xs ${notice.tone === 'ok' ? 'text-emerald-300' : 'text-red-400'}`}>{notice.text}</p>
      )}

      {/* The second click for a money action */}
      {pending && (
        <div className="mt-3 space-y-2 rounded-xl border border-white/15 bg-black/30 p-3">
          <p className="text-xs text-zinc-300">{pending.detail}</p>
          <div className="flex gap-2">
            <button type="button" className={primary} disabled={busy} onClick={() => act(pending.run)}>
              {busy ? 'Working…' : pending.label}
            </button>
            <button type="button" className={button} disabled={busy} onClick={() => setPending(null)}>
              Go back
            </button>
          </div>
        </div>
      )}

      {owner && !pending && (
        <>
          {/* Choosing a first plan */}
          {(s.status === 'unpaid' || s.status === 'ended') && (
            <PlanList
              plans={s.plans}
              currency={s.currency}
              currentKey={null}
              actionLabel="Choose"
              disabled={busy || !s.checkoutAllowed}
              onPick={choosePlan}
            />
          )}
          {(s.status === 'unpaid' || s.status === 'ended') && !s.checkoutAllowed && (
            <p className="mt-2 text-xs text-zinc-400">
              Card payments are not open for your country yet. Your assistant stays in preview until they are.
              {s.countryEditable && ' If your billing country is wrong, change it above.'}
            </p>
          )}

          {/* Managing a plan */}
          {hasPlan && (
            <div className="mt-4 flex flex-wrap gap-2">
              {(s.status === 'past_due' || s.status === 'suspended') && (
                <button
                  type="button"
                  className={primary}
                  disabled={busy}
                  onClick={() =>
                    setPending({
                      label: `Pay ${formatPrice(sub?.amount_minor ?? null, sub?.currency ?? s.currency)}`,
                      detail: `You'll pay ${formatPrice(sub?.amount_minor ?? null, sub?.currency ?? s.currency)} on Paystack's secure page with any card. ${
                        s.status === 'suspended'
                          ? 'Your assistant goes live again as soon as it is paid, with a new monthly cycle from today.'
                          : 'Your plan carries on as before.'
                      }`,
                      run: () => toCheckout('pay-overdue', {}),
                    })
                  }
                >
                  Pay now
                </button>
              )}
              {s.status === 'active' && (
                <button type="button" className={button} disabled={busy} onClick={() => setChoosing((c) => !c)}>
                  {choosing ? 'Close plans' : 'Change plan'}
                </button>
              )}
              {(s.status === 'active' || s.status === 'ending' || s.status === 'past_due') && (
                <button
                  type="button"
                  className={button}
                  disabled={busy}
                  onClick={() =>
                    setPending({
                      label: 'Continue to Paystack',
                      detail:
                        "To save a new card, Paystack charges it a small amount that is refunded straight away. Your plan isn't charged.",
                      run: () => toCheckout('card', {}),
                    })
                  }
                >
                  Update card
                </button>
              )}
              {s.status === 'active' && (
                <button type="button" className={button} disabled={busy} onClick={() => setCancel(true)}>
                  Cancel plan
                </button>
              )}
              {s.status === 'ending' && (
                <button type="button" className={button} disabled={busy} onClick={() => setCancel(false)}>
                  Keep my plan
                </button>
              )}
            </div>
          )}

          {s.status === 'active' && choosing && (
            <PlanList
              plans={s.plans}
              currency={s.currency}
              currentKey={sub?.plan_key ?? null}
              actionLabel="Switch"
              disabled={busy}
              onPick={changePlan}
            />
          )}

          {/* Top-up packs */}
          {(s.status === 'active' || s.status === 'ending') && s.packs.length > 0 && (
            <div className="mt-5">
              <h3 className="text-xs font-semibold uppercase tracking-widest text-zinc-400">Top-up packs</h3>
              <ul className="mt-2 space-y-2">
                {s.packs.map((pack) => (
                  <li key={pack.key} className="flex items-center justify-between gap-3 text-sm text-zinc-300">
                    <span>
                      {pack.name} · {formatPrice(pack.amountMinor, s.currency)}
                    </span>
                    <button
                      type="button"
                      className={button}
                      disabled={busy || pack.amountMinor === null || !s.card.saved}
                      onClick={() => buyPack(pack)}
                    >
                      Buy
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </Shell>
  );
}

/**
 * The billing country, with a way to correct it. Shown only while the
 * database still allows a change (no plan, card or payment yet).
 */
function BillingCountry(props: {
  countryCode: string | null;
  disabled: boolean;
  onSave: (country: string) => Promise<void>;
}) {
  const countries = useMemo(() => countryOptions('en'), []);
  const [editing, setEditing] = useState(false);
  const [choice, setChoice] = useState(props.countryCode ?? '');
  const current = countries.find((c) => c.code === props.countryCode)?.name ?? 'Not set';

  if (!editing) {
    return (
      <p className="mt-3 text-xs text-zinc-400">
        Billing country: <span className="text-zinc-200">{current}</span>
        {' · '}
        <button
          type="button"
          className="font-semibold text-lc-accent-text underline-offset-2 hover:underline disabled:opacity-50"
          disabled={props.disabled}
          onClick={() => {
            setChoice(props.countryCode ?? '');
            setEditing(true);
          }}
        >
          Change
        </button>
      </p>
    );
  }

  return (
    <div className="mt-3 space-y-2 rounded-xl border border-white/15 bg-black/30 p-3">
      <label htmlFor="billing-country" className="block text-xs text-zinc-300">
        Billing country. It sets the currency your plan is billed in.
      </label>
      <select
        id="billing-country"
        value={choice}
        onChange={(e) => setChoice(e.target.value)}
        className="lc-field w-full rounded-lg px-2 py-1.5 text-sm"
      >
        <option value="" disabled>
          Choose your country
        </option>
        {countries.map((c) => (
          <option key={c.code} value={c.code}>
            {c.name}
          </option>
        ))}
      </select>
      <div className="flex gap-2">
        <button
          type="button"
          className={primary}
          disabled={props.disabled || !choice || choice === props.countryCode}
          onClick={() => {
            void props.onSave(choice).then(() => setEditing(false));
          }}
        >
          {props.disabled ? 'Saving…' : 'Save country'}
        </button>
        <button type="button" className={button} disabled={props.disabled} onClick={() => setEditing(false)}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <section id="plan" className="lc-panel w-full scroll-mt-6 rounded-2xl p-5 md:p-6">
      <h2 className="font-lc-display text-base font-semibold text-zinc-100">Your plan</h2>
      {children}
    </section>
  );
}

function PlanList(props: {
  plans: BillingPlanOption[];
  currency: string | null;
  currentKey: string | null;
  actionLabel: string;
  disabled: boolean;
  onPick: (plan: BillingPlanOption) => void;
}) {
  return (
    <>
      <ul className="mt-4 space-y-2">
        {props.plans
          .filter((plan) => plan.amountMinor !== null)
          .map((plan) => (
            <li
              key={plan.key}
              className="flex flex-col gap-2 rounded-xl border border-white/10 bg-black/20 p-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div>
                <p className="text-sm font-semibold text-zinc-100">{plan.name}</p>
                <p className="text-xs text-zinc-400">{planLine(plan, props.currency)}</p>
              </div>
              {plan.key === props.currentKey ? (
                <span className="text-xs text-zinc-400">Your plan</span>
              ) : (
                <button type="button" className={button} disabled={props.disabled} onClick={() => props.onPick(plan)}>
                  {props.actionLabel}
                </button>
              )}
            </li>
          ))}
      </ul>
      <p className="mt-2 text-xs text-zinc-400">{PLAN_USAGE_NOTE}</p>
    </>
  );
}
