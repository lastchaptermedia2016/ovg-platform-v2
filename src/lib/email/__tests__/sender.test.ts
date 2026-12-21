import { describe, expect, it, vi } from 'vitest';
import { EmailConfigError, EmailSendError, getEmailSender, readEmailConfig, type EmailMessage, type FetchLike } from '..';
import { RESEND_SEND_URL } from '../providers/resend';

const ENV = {
  EMAIL_PROVIDER: 'resend',
  EMAIL_FROM: 'Acme Voice <hello@mail.acme.test>',
  EMAIL_API_KEY: 're_test_key',
};

const MESSAGE: EmailMessage = {
  to: 'owner@customer.test',
  subject: 'Hello',
  html: '<p>Hello</p>',
  text: 'Hello',
};

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function mockFetch(response: Response | Error) {
  return vi.fn<FetchLike>(async () => {
    if (response instanceof Error) throw response;
    return response;
  });
}

describe('getEmailSender with Resend', () => {
  it('posts the message to Resend and returns its id', async () => {
    const fetchMock = mockFetch(jsonResponse(200, { id: 'msg_123' }));
    const sender = getEmailSender({ env: ENV, fetch: fetchMock });

    const result = await sender.send({ ...MESSAGE, tags: ['welcome'], idempotencyKey: 'welcome:acct-1' });

    expect(result).toEqual({ id: 'msg_123' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(RESEND_SEND_URL);
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({
      Authorization: 'Bearer re_test_key',
      'Content-Type': 'application/json',
      'Idempotency-Key': 'welcome:acct-1',
    });
    expect(JSON.parse(String(init.body))).toEqual({
      from: ENV.EMAIL_FROM,
      to: ['owner@customer.test'],
      subject: 'Hello',
      html: '<p>Hello</p>',
      text: 'Hello',
      tags: [{ name: 'welcome', value: 'true' }],
    });
  });

  it('leaves out tags and the idempotency header when none are given', async () => {
    const fetchMock = mockFetch(jsonResponse(200, { id: 'msg_1' }));
    await getEmailSender({ env: ENV, fetch: fetchMock }).send(MESSAGE);

    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers).not.toHaveProperty('Idempotency-Key');
    expect(JSON.parse(String(init.body))).not.toHaveProperty('tags');
  });

  it('throws EmailSendError with the provider message when Resend rejects the email', async () => {
    const fetchMock = mockFetch(
      jsonResponse(422, { statusCode: 422, name: 'validation_error', message: 'Invalid `to` field.' }),
    );
    const send = getEmailSender({ env: ENV, fetch: fetchMock }).send(MESSAGE);

    await expect(send).rejects.toBeInstanceOf(EmailSendError);
    await expect(send).rejects.toMatchObject({
      provider: 'resend',
      status: 422,
      providerCode: 'validation_error',
      message: 'Resend rejected the email (422): Invalid `to` field.',
    });
  });

  it('throws EmailSendError when the provider answers with a non-JSON error', async () => {
    const fetchMock = mockFetch(new Response('Bad gateway', { status: 502, statusText: 'Bad Gateway' }));
    await expect(getEmailSender({ env: ENV, fetch: fetchMock }).send(MESSAGE)).rejects.toMatchObject({
      name: 'EmailSendError',
      status: 502,
      providerCode: null,
    });
  });

  it('throws EmailSendError when Resend cannot be reached', async () => {
    const fetchMock = mockFetch(new TypeError('fetch failed'));
    await expect(getEmailSender({ env: ENV, fetch: fetchMock }).send(MESSAGE)).rejects.toMatchObject({
      name: 'EmailSendError',
      status: null,
      message: 'Could not reach Resend to send the email.',
    });
  });

  it('throws EmailSendError when a success response has no id', async () => {
    const fetchMock = mockFetch(jsonResponse(200, {}));
    await expect(getEmailSender({ env: ENV, fetch: fetchMock }).send(MESSAGE)).rejects.toBeInstanceOf(
      EmailSendError,
    );
  });

  it('rejects invalid tags before calling the provider', async () => {
    const fetchMock = mockFetch(jsonResponse(200, { id: 'x' }));
    await expect(
      getEmailSender({ env: ENV, fetch: fetchMock }).send({ ...MESSAGE, tags: ['usage 80%'] }),
    ).rejects.toBeInstanceOf(EmailSendError);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('email configuration', () => {
  it('does not throw when the sender is created without configuration', () => {
    expect(() => getEmailSender({ env: {} })).not.toThrow();
  });

  it.each([
    ['EMAIL_PROVIDER', { ...ENV, EMAIL_PROVIDER: undefined }],
    ['EMAIL_FROM', { ...ENV, EMAIL_FROM: '' }],
    ['EMAIL_API_KEY', { ...ENV, EMAIL_API_KEY: '   ' }],
  ])('throws EmailConfigError at send time when %s is missing', async (name, env) => {
    const fetchMock = mockFetch(jsonResponse(200, { id: 'x' }));
    const send = getEmailSender({ env, fetch: fetchMock }).send(MESSAGE);

    await expect(send).rejects.toBeInstanceOf(EmailConfigError);
    await expect(send).rejects.toThrow(name);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('names every missing variable at once', () => {
    expect(() => readEmailConfig({})).toThrow(
      'Email is not configured: set EMAIL_PROVIDER, EMAIL_FROM, EMAIL_API_KEY. See docs/EMAIL.md.',
    );
  });

  it('rejects an unsupported provider', () => {
    expect(() => readEmailConfig({ ...ENV, EMAIL_PROVIDER: 'carrier-pigeon' })).toThrow(EmailConfigError);
  });

  it('accepts a bare or named sender and rejects anything else', () => {
    expect(readEmailConfig({ ...ENV, EMAIL_FROM: 'hello@mail.acme.test' }).from).toBe('hello@mail.acme.test');
    expect(readEmailConfig({ ...ENV, EMAIL_PROVIDER: ' Resend ' }).provider).toBe('resend');
    expect(() => readEmailConfig({ ...ENV, EMAIL_FROM: 'Acme Voice' })).toThrow(EmailConfigError);
  });
});
