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
