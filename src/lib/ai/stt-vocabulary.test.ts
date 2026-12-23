import { describe, expect, it } from 'vitest';
import { PLATFORM_VOCABULARY, sttVocabularyPrompt } from './stt-vocabulary';

describe('sttVocabularyPrompt (voice test 2026-12-08: "Levers & Locks" was heard as "ebils and locks")', () => {
  it('the tenant\'s own name comes first, as spelled and as said', () => {
    const prompt = sttVocabularyPrompt('Levers & Locks');
    expect(prompt.startsWith('Levers & Locks, Levers and Locks, ')).toBe(true);
    expect(prompt).toContain('Lastchapter AI');
  });
  it('a name without "&" is given once', () => {
    expect(sttVocabularyPrompt('Acme Doors').startsWith('Acme Doors, Hannah, ')).toBe(true);
  });
  it('no tenant name: the platform vocabulary alone', () => {
    expect(sttVocabularyPrompt('').startsWith('Hannah, Lastchapter AI, ')).toBe(true);
    expect(sttVocabularyPrompt(undefined).startsWith('Hannah, ')).toBe(true);
  });
  it('primes no retired brand names', () => {
    expect(PLATFORM_VOCABULARY.join(' ')).not.toMatch(/zeeder|omniverge|\bovg\b|last chapter media/i);
  });
  it('a long name is cut, so the prompt stays within Whisper\'s limit', () => {
    expect(sttVocabularyPrompt('x'.repeat(500)).length).toBeLessThan(700);
  });
});
