import { describe, expect, it } from 'vitest';
import {
  NEUTRAL_ACCENT,
  THEME_SURFACE,
  accentForText,
  contrastRatio,
  textOnAccent,
  themeVariables,
} from '../theme';

describe('contrastRatio', () => {
  it('is 21 for black on white and 1 for a colour on itself', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 1);
    expect(contrastRatio('#e8032c', '#e8032c')).toBeCloseTo(1, 5);
  });
});

describe('textOnAccent', () => {
  it('puts white text on the platform red and dark text on a pale accent', () => {
    expect(textOnAccent('#e8032c')).toBe('#ffffff');
    expect(textOnAccent('#ffd700')).toBe('#121318');
  });
});

describe('accentForText', () => {
  it('lifts a dark accent until it reads on the dark glass', () => {
    const lifted = accentForText('#0a1f6b');
    expect(contrastRatio(lifted, THEME_SURFACE)).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps an accent that already reads', () => {
    expect(accentForText('#00e5ff')).toBe('#00e5ff');
  });

  it('lifts the platform red, which is under AA on the glass', () => {
    const lifted = accentForText('#e8032c');
    expect(lifted).not.toBe('#e8032c');
    expect(contrastRatio(lifted, THEME_SURFACE)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('themeVariables', () => {
  it('builds all three variables from a brand accent', () => {
    expect(themeVariables('#E8032C')).toEqual({
      '--lc-accent': '#e8032c',
      '--lc-on-accent': '#ffffff',
      '--lc-accent-text': accentForText('#e8032c'),
    });
  });

  it('stays neutral without a brand colour, never falling back to another brand', () => {
    for (const missing of [null, undefined, '', 'red', '#12']) {
      expect(themeVariables(missing)['--lc-accent']).toBe(NEUTRAL_ACCENT);
    }
  });
});

describe('themeVariables panel border', () => {
  it('adds a soft see-through hairline from the brand border colour', () => {
    expect(themeVariables('#e8032c', '#D4AF37')['--lc-panel-border']).toBe(
      'color-mix(in srgb, #d4af37 25%, transparent)',
    );
  });

  it('leaves the neutral line when the brand has no border colour', () => {
    for (const missing of [null, undefined, '', 'gold']) {
      expect(themeVariables('#e8032c', missing)).not.toHaveProperty('--lc-panel-border');
    }
  });
});
