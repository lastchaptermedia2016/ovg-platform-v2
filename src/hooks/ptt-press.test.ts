import { describe, expect, it } from 'vitest';
import { createPttPress } from './ptt-press';

/**
 * Push-to-talk: the mic opens only after the browser grants it (getUserMedia), which can take long (the
 * "Allow microphone?" prompt on first use). A release before then must cancel the press, or the recording starts
 * after the button is up and runs on by itself to its 15-second cap (review 2026-12-08).
 */
describe('createPttPress', () => {
  it('a press still held when the mic opens records', () => {
    const p = createPttPress();
    const press = p.press();
    expect(p.isHeld(press)).toBe(true);
  });

  it('a release before the mic opens cancels that press', () => {
    const p = createPttPress();
    const press = p.press();
    p.release();
    expect(p.isHeld(press)).toBe(false);
  });

  it('an earlier press released, then a new press held: only the new one records', () => {
    const p = createPttPress();
    const first = p.press();
    p.release();
    const second = p.press();
    expect(p.isHeld(first)).toBe(false);
    expect(p.isHeld(second)).toBe(true);
  });
});
