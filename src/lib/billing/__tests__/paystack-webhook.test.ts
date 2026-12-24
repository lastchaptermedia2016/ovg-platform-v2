import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parsePaystackEvent, verifyPaystackSignature, WEBHOOK_TOLERANCE_SECONDS } from '../paystack';

const SIGNING = 'whsec_test_signing_secret';
const SECRET = 'sk_test_secret_key';
const BODY = JSON.stringify({ event: 'charge.success', data: { id: 42, reference: 'lc_subscribe_abc' } });
const NOW = 1_800_000_000;

function v1(t: number, body = BODY, secret = SIGNING) {
  return createHmac('sha512', secret).update(`${t}.${body}`).digest('hex');
}
function legacy(body = BODY, secret = SECRET) {
  return createHmac('sha512', secret).update(body).digest('hex');
}
function check(overrides: Partial<Parameters<typeof verifyPaystackSignature>[0]>) {
  return verifyPaystackSignature({
    rawBody: BODY,
    signatureHeader: null,
    legacyHeader: null,
    signingSecret: SIGNING,
    secretKey: SECRET,
    nowSeconds: NOW,
    ...overrides,
  });
}

describe('verifyPaystackSignature', () => {
  it('accepts a signed header over the timestamp and raw body', () => {
    expect(check({ signatureHeader: `t=${NOW},v1=${v1(NOW)}` })).toEqual({ ok: true, scheme: 'v1' });
  });

  it('accepts any of two signatures while a secret is rotated, and a key id before the signature', () => {
    const header = `t=${NOW},v1=${'0'.repeat(128)},v1=key_2:${v1(NOW)}`;
    expect(check({ signatureHeader: header })).toEqual({ ok: true, scheme: 'v1' });
  });

  it('refuses a changed body, a wrong secret and an old timestamp', () => {
    expect(check({ signatureHeader: `t=${NOW},v1=${v1(NOW)}`, rawBody: BODY + ' ' }).ok).toBe(false);
    expect(check({ signatureHeader: `t=${NOW},v1=${v1(NOW, BODY, 'whsec_other')}` }).ok).toBe(false);
    const old = NOW - WEBHOOK_TOLERANCE_SECONDS - 1;
    expect(check({ signatureHeader: `t=${old},v1=${v1(old)}` })).toEqual({ ok: false, reason: 'stale timestamp' });
  });

  it('does not fall back to the older header when the signed one fails', () => {
    const result = check({ signatureHeader: `t=${NOW},v1=${'a'.repeat(128)}`, legacyHeader: legacy() });
    expect(result).toEqual({ ok: false, reason: 'signature mismatch' });
  });

  it('accepts the older header made with the secret key', () => {
    expect(check({ legacyHeader: legacy() })).toEqual({ ok: true, scheme: 'legacy' });
    expect(check({ legacyHeader: legacy(BODY, 'sk_test_other') }).ok).toBe(false);
  });

  it('refuses a request with no signature, or with no secret configured', () => {
    expect(check({})).toEqual({ ok: false, reason: 'no signature' });
    expect(check({ legacyHeader: legacy(), secretKey: null, signingSecret: null }).ok).toBe(false);
  });
});

describe('parsePaystackEvent', () => {
  it('keys an event by type, reference and body, so a repeat is recognised', () => {
    const a = parsePaystackEvent(BODY);
    const b = parsePaystackEvent(BODY);
    expect(a?.type).toBe('charge.success');
    expect(a?.reference).toBe('lc_subscribe_abc');
    expect(a?.key).toBe(b?.key);
    expect(a?.key.startsWith('charge.success:lc_subscribe_abc:')).toBe(true);
  });

  it('gives a different key to a different delivery body', () => {
    const other = JSON.stringify({ event: 'charge.success', data: { id: 42, reference: 'lc_subscribe_abc', x: 1 } });
    expect(parsePaystackEvent(other)?.key).not.toBe(parsePaystackEvent(BODY)?.key);
  });

  it('returns null for a body that is not a Paystack event', () => {
    expect(parsePaystackEvent('not json')).toBeNull();
    expect(parsePaystackEvent(JSON.stringify({ hello: 'world' }))).toBeNull();
  });
});
