/**
 * Push-to-talk presses: whether the press that asked for the mic is still held when the mic opens. Opening the mic
 * waits on the browser (the "Allow microphone?" prompt on first use), so the button can be released first; that
 * press must then not record (review 2026-12-08: it recorded on by itself to the 15-second cap).
 */
export interface PttPress {
  /** The button went down: a new press, returned so the code that opens the mic can ask about it later. */
  press(): number;
  /** The button came up (or the press was cancelled). */
  release(): void;
  /** Is this press still held? False once released, or once a later press began. */
  isHeld(press: number): boolean;
}

export function createPttPress(): PttPress {
  let current = 0;
  let held = false;
  return {
    press() { current += 1; held = true; return current; },
    release() { held = false; },
    isHeld(press) { return held && press === current; },
  };
}
