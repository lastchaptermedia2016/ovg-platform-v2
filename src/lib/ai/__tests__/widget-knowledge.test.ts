import { describe, it, expect } from 'vitest';
import { buildTurnKnowledge } from '../widget-knowledge';
import { TURN_KNOWLEDGE_HEADING } from '../system-prompt-builder';

const ENTRIES = [
  { title: 'About us', content: 'Family business since 1998.', category: 'company' },
  { title: 'Geyser repairs', content: 'We repair and replace geysers. '.repeat(20), category: 'services' },
  { title: 'Opening hours', content: 'Weekdays 8am to 5pm, Saturdays 8am to noon.', category: 'hours' },
  { title: 'Blocked drains', content: 'Drain unblocking with a camera inspection. '.repeat(10), category: 'services' },
];

describe('buildTurnKnowledge', () => {
  it('never exceeds the budget, for any budget', () => {
    for (const budget of [0, 10, 60, 120, 300, 700, 2000, 6000]) {
      const message = buildTurnKnowledge({ entries: ENTRIES, latestMessage: 'geyser burst, are you open saturday?', charBudget: budget });
      expect((message ?? '').length).toBeLessThanOrEqual(budget);
    }
  });

  it('puts the most relevant entry first and keeps it when the budget is tight', () => {
    const message = buildTurnKnowledge({ entries: ENTRIES, latestMessage: 'What are your opening hours?', charBudget: 160 });
    expect(message).not.toBeNull();
    expect(message!.startsWith(TURN_KNOWLEDGE_HEADING)).toBe(true);
    expect(message).toContain('Opening hours');
    expect(message).not.toContain('About us');
  });

  it('breaks a tie with the visitor’s previous message', () => {
    const message = buildTurnKnowledge({
      entries: ENTRIES,
      latestMessage: 'How much does that cost?',
      previousMessage: 'My drain is blocked',
      charBudget: 6000,
    });
    expect(message!.indexOf('Blocked drains')).toBeLessThan(message!.indexOf('Geyser repairs'));
  });

  it('returns null with no knowledge base', () => {
    expect(buildTurnKnowledge({ entries: [], latestMessage: 'hello', charBudget: 6000 })).toBeNull();
  });
});
