import { beforeEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.fn();
const paymentRow = { value: null as null | { reference: string; status: string; created_at: string } };
const refundUpdates: unknown[] = [];

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: {
    rpc: (...args: unknown[]) => rpc(...args),
    from: (table: string) => {
      if (table !== 'billing_payments') throw new Error(`unexpected table ${table}`);
      return {
        select: () => ({
          eq: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: paymentRow.value, error: null }) }) }),
        }),
        update: (values: unknown) => {
          refundUpdates.push(values);
          return { eq: () => ({ eq: () => Promise.resolve({ error: null }) }) };
        },
      };
    },
  },
}));

const verifyTransaction = vi.fn();
const chargeAuthorization = vi.fn();
const refundTransaction = vi.fn();

vi.mock('../paystack', async () => {
  const actual = await vi.importActual<typeof import('../paystack')>('../paystack');
  return {
    ...actual,
    verifyTransaction: (...args: unknown[]) => verifyTransaction(...args),
    chargeAuthorization: (...args: unknown[]) => chargeAuthorization(...args),
    refundTransaction: (...args: unknown[]) => refundTransaction(...args),
    initializeTransaction: vi.fn(),
  };
});

import { PaystackError } from '../paystack';
import { chargeSavedCard, settlePayment } from '../payments';

const NOW = new Date('2027-01-10T08:00:00Z');

function tx(status: string, amount = 129900) {
  return {
    id: 991,
    status,
    reference: 'lc_renewal_1',
    amount,
    currency: 'ZAR',
    paid_at: '2027-01-10T07:59:00Z',
    gateway_response: status === 'failed' ? 'Declined' : 'Approved',
    customer: { customer_code: 'CUS_1' },
    authorization: {
      authorization_code: 'AUTH_1',
      reusable: true,
      brand: 'visa',
      last4: '4081',
      exp_month: '12',
      exp_year: '2030',
    },
  };
}

function rpcCalls(name: string) {
  return rpc.mock.calls.filter((call) => call[0] === name);
}

beforeEach(() => {
  rpc.mockReset();
  verifyTransaction.mockReset();
  chargeAuthorization.mockReset();
  refundTransaction.mockReset();
  refundUpdates.length = 0;
  paymentRow.value = { reference: 'lc_renewal_1', status: 'pending', created_at: '2027-01-10T07:58:00Z' };
  rpc.mockImplementation((name: string) => {
    if (name === 'platform_setting_int') return Promise.resolve({ data: 30, error: null });
    if (name === 'billing_apply_payment') return Promise.resolve({ data: { result: 'applied' }, error: null });
    if (name === 'billing_fail_payment') return Promise.resolve({ data: { result: 'recorded' }, error: null });
    return Promise.reject(new Error(`unexpected rpc ${name}`));
  });
});

describe('settlePayment', () => {
  it('applies a payment with the amount Paystack verified, not anything the customer sent', async () => {
    verifyTransaction.mockResolvedValue(tx('success', 129900));
    expect(await settlePayment('lc_renewal_1', NOW)).toBe('applied');
    const [, args] = rpcCalls('billing_apply_payment')[0];
    expect(args).toMatchObject({
      p_payment: {
        reference: 'lc_renewal_1',
        amount_minor: 129900,
        currency: 'ZAR',
        authorization: { code: 'AUTH_1', reusable: true, last4: '4081' },
      },
    });
  });

  it('requests a refund when the database says the money must go back', async () => {
    verifyTransaction.mockResolvedValue(tx('success', 1));
    rpc.mockImplementation((name: string) =>
      name === 'billing_apply_payment'
        ? Promise.resolve({ data: { result: 'refund' }, error: null })
        : Promise.reject(new Error(`unexpected rpc ${name}`)),
    );
    expect(await settlePayment('lc_renewal_1', NOW)).toBe('refunded');
    expect(refundTransaction).toHaveBeenCalledWith('lc_renewal_1');
    expect(refundUpdates).toEqual([{ refund_status: 'requested' }]);
  });

  it('does not ask Paystack again about a payment already applied', async () => {
    paymentRow.value = { reference: 'lc_renewal_1', status: 'success', created_at: '2027-01-10T07:58:00Z' };
    expect(await settlePayment('lc_renewal_1', NOW)).toBe('already_applied');
    expect(verifyTransaction).not.toHaveBeenCalled();
  });

  it('records a declined payment', async () => {
    verifyTransaction.mockResolvedValue(tx('failed'));
    expect(await settlePayment('lc_renewal_1', NOW)).toBe('failed');
    expect(rpcCalls('billing_fail_payment')[0][1]).toMatchObject({ p_reason: 'Declined', p_abandoned: false });
  });

  it('waits on an unfinished payment, then gives up on it after the timeout', async () => {
    verifyTransaction.mockResolvedValue(tx('abandoned'));
    expect(await settlePayment('lc_renewal_1', NOW)).toBe('pending');
    expect(rpcCalls('billing_fail_payment')).toHaveLength(0);

    expect(await settlePayment('lc_renewal_1', new Date('2027-01-10T08:40:00Z'))).toBe('failed');
    expect(rpcCalls('billing_fail_payment')[0][1]).toMatchObject({ p_abandoned: true });
  });

  it('still applies a payment Paystack completed after it was given up on', async () => {
    paymentRow.value = { reference: 'lc_renewal_1', status: 'abandoned', created_at: '2027-01-10T07:00:00Z' };
    verifyTransaction.mockResolvedValue(tx('success'));
    expect(await settlePayment('lc_renewal_1', NOW)).toBe('applied');
  });

  it('ignores a reference that is not one of the platform payments', async () => {
    paymentRow.value = null;
    expect(await settlePayment('someone_else', NOW)).toBe('unknown');
    expect(verifyTransaction).not.toHaveBeenCalled();
  });
});

describe('chargeSavedCard', () => {
  const intent = {
    status: 'pending',
    reference: 'lc_renewal_1',
    amount_minor: 129900,
    currency: 'ZAR',
    email: 'owner@example.com',
    authorization_code: 'AUTH_1',
    customer_code: 'CUS_1',
  };

  it('charges the amount the database set and settles from Paystack', async () => {
    rpc.mockImplementation((name: string) => {
      if (name === 'billing_begin_payment') return Promise.resolve({ data: [intent], error: null });
      if (name === 'billing_apply_payment') return Promise.resolve({ data: { result: 'applied' }, error: null });
      return Promise.reject(new Error(`unexpected rpc ${name}`));
    });
    chargeAuthorization.mockResolvedValue(undefined);
    verifyTransaction.mockResolvedValue(tx('success'));
    expect(await chargeSavedCard({ accountId: 'acc-1', kind: 'renewal' })).toBe('applied');
    expect(chargeAuthorization).toHaveBeenCalledWith(
      expect.objectContaining({ amountMinor: 129900, currency: 'ZAR', authorizationCode: 'AUTH_1' }),
    );
  });

  it('records a declined charge when Paystack refuses the request and has no transaction', async () => {
    rpc.mockImplementation((name: string) => {
      if (name === 'billing_begin_payment') return Promise.resolve({ data: [intent], error: null });
      if (name === 'billing_fail_payment') return Promise.resolve({ data: { result: 'recorded' }, error: null });
      return Promise.reject(new Error(`unexpected rpc ${name}`));
    });
    chargeAuthorization.mockRejectedValue(new PaystackError('Authorization code is invalid', 400));
    verifyTransaction.mockResolvedValue(null);
    expect(await chargeSavedCard({ accountId: 'acc-1', kind: 'renewal' })).toBe('failed');
    expect(rpcCalls('billing_fail_payment')[0][1]).toMatchObject({ p_abandoned: false });
  });

  it('does not charge when the account has no saved card', async () => {
    rpc.mockImplementation((name: string) =>
      name === 'billing_begin_payment'
        ? Promise.resolve({ data: [{ ...intent, status: 'failed', authorization_code: null }], error: null })
        : Promise.reject(new Error(`unexpected rpc ${name}`)),
    );
    expect(await chargeSavedCard({ accountId: 'acc-1', kind: 'renewal' })).toBe('failed');
    expect(chargeAuthorization).not.toHaveBeenCalled();
  });
});
