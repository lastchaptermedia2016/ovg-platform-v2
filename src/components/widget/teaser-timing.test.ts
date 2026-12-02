/**
 * The teaser's timing is the tenant's (widget_config.peekDelayMs / peekDurationMs), with
 * today's behaviour as the default: it appears after 3 s and stays. First contact, 2026-12-02:
 * a site with its own assistant lets the receptionist's teaser wait its turn and fade.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const widget = read('./ChatWidget.tsx');
const page = read('../../app/widget/[tenantId]/page.tsx');
const css = read('./widget.css');

describe('teaser timing', () => {
  it('appears after the tenant\'s delay, 3 s by default (no fixed timer)', () => {
    expect(widget).toMatch(/peekDelayMs \?\? 3000/);
    expect(widget).not.toMatch(/setShowPeek\(true\);\s*\}\s*\},\s*3000\)/);
  });
  it('fades after the tenant\'s duration when set; stays when 0 or unset', () => {
    expect(widget).toMatch(/peekDurationMs && peekDurationMs > 0/);
    expect(widget).toMatch(/widget-teaser--leaving/);
  });
  it('the widget page passes both settings from widget_config', () => {
    expect(page).toMatch(/peekDelayMs=\{peekDelayMs\}/);
    expect(page).toMatch(/peekDurationMs=\{peekDurationMs\}/);
  });
  it('a teaser cut off mid-fade never leaves the next one invisible (it would block the page unseen)', () => {
    const effect = widget.slice(widget.indexOf('const [peekLeaving, setPeekLeaving]'), widget.indexOf('}, [showPeek, peekDurationMs]);'));
    expect(effect).toMatch(/return \(\) => \{[^}]*setPeekLeaving\(false\)/);
  });
  it('the fade is skipped with reduced motion', () => {
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[^@]*\.widget-teaser--leaving/);
  });
});
