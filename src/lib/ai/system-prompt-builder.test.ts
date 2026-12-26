import { describe, expect, it } from 'vitest';
import { buildSystemPrompt } from './system-prompt-builder';

describe('buildSystemPrompt: the shop\'s name as it may be heard', () => {
  it('a name that sounds like the business\'s is the business (voice test 2026-12-08: "Who owns ebils and locks?" got "I don\'t have that information")', () => {
    const prompt = buildSystemPrompt({ name: 'Levers & Locks' }, {}, {}, 'public', []);
    expect(prompt).toContain('Visitors often speak, and speech recognition can mishear "Levers & Locks"');
    expect(prompt).toContain('a name that sounds like or is spelled close to "Levers & Locks" means Levers & Locks');
  });
  it('the client portal is unchanged', () => {
    expect(buildSystemPrompt({ name: 'Levers & Locks' }, {}, {}, 'client', [])).not.toContain('speech recognition can mishear');
  });
});

describe('buildSystemPrompt: prices only from the knowledge base', () => {
  it('a price not in the knowledge base is never invented: the team confirms it on quotation', () => {
    const prompt = buildSystemPrompt({ name: 'Levers & Locks' }, {}, {}, 'public', []);
    expect(prompt).toContain('ONLY when the price is explicitly stated in your knowledge base');
    expect(prompt).toContain('never invent or estimate a number');
    expect(prompt).not.toContain('Quote pricing in both USD ($) and ZAR (R) when relevant.');
  });
});

describe('buildSystemPrompt: white-label provider branding', () => {
  const OLD_BRANDS = /zeeder|omniverge|\bovg\b|pierre ai/i;

  it('names no hardcoded platform brand on either surface', () => {
    for (const surface of ['public', 'client'] as const) {
      const prompt = buildSystemPrompt({ name: 'Levers & Locks' }, {}, {}, surface, []);
      expect(prompt).not.toMatch(OLD_BRANDS);
      expect(prompt).not.toContain('Lastchapter');
    }
  });

  it('credits the reseller when the tenant shows the "Powered by" badge', () => {
    const prompt = buildSystemPrompt(
      { name: 'Levers & Locks', show_ovg_branding: true, provider: { name: 'Acme Digital' } },
      {},
      {},
      'public',
      [],
    );
    expect(prompt).toContain('powered by Acme Digital');
  });

  it('names no provider when the badge is off', () => {
    const prompt = buildSystemPrompt(
      { name: 'Levers & Locks', show_ovg_branding: false, provider: { name: 'Acme Digital' } },
      {},
      {},
      'public',
      [],
    );
    expect(prompt).not.toContain('Acme Digital');
    expect(prompt).toContain('Do not name the company that provides the technology');
  });

  it('introduces the client co-pilot by the assistant name and the reseller as provider', () => {
    const prompt = buildSystemPrompt(
      { name: 'Levers & Locks', provider: { name: 'Acme Digital' } },
      {},
      {},
      'client',
      [],
    );
    expect(prompt).toContain('You are Hannah, an authentic, warm, and supportive AI co-pilot');
    expect(prompt).toContain('a client of "Acme Digital"');
  });

  it('lets the caller override the provider name', () => {
    const prompt = buildSystemPrompt(
      { name: 'Levers & Locks', provider: { name: 'Acme Digital' } },
      { resellerName: 'Other Co' },
      {},
      'client',
      [],
    );
    expect(prompt).toContain('a client of "Other Co"');
  });
});

describe('buildSystemPrompt: no second introduction after the widget greeting', () => {
  it('tells the model it has already greeted and never to introduce itself unasked', () => {
    const prompt = buildSystemPrompt({ name: 'Kaap Coffee' }, {}, {}, 'public', []);
    expect(prompt).toContain('That greeting is your first message in this conversation, so you have already said hello.');
    expect(prompt).toContain('Never open a reply with a greeting or an introduction of yourself, on any turn.');
    expect(prompt).not.toContain('open with your warm greeting');
  });
});
