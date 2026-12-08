import { describe, expect, it } from 'vitest';
import { sttVocabularyPrompt } from './stt-vocabulary';

describe('sttVocabularyPrompt (voice test 2026-12-08: "Levers & Locks" was heard as "ebils and locks")', () => {
  it('the tenant\'s own name comes first, as spelled and as said', () => {
    const prompt = sttVocabularyPrompt('Levers & Locks');
    expect(prompt.startsWith('Levers & Locks, Levers and Locks, ')).toBe(true);
    expect(prompt).toContain('Zeeder');
  });
  it('a name without "&" is given once', () => {
    expect(sttVocabularyPrompt('Acme Doors').startsWith('Acme Doors, Zeeder, ')).toBe(true);
  });
  it('no tenant name: the platform vocabulary alone', () => {
    expect(sttVocabularyPrompt('').startsWith('Zeeder, ')).toBe(true);
    expect(sttVocabularyPrompt(undefined).startsWith('Zeeder, ')).toBe(true);
  });
  it('a long name is cut, so the prompt stays within Whisper\'s limit', () => {
    expect(sttVocabularyPrompt('x'.repeat(500)).length).toBeLessThan(700);
  });
});
