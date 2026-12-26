import { describe, expect, it } from 'vitest';
import { businessInitials } from '@/components/client/ConsoleHeader';
import { relativeTimeLabel } from '@/components/client/dashboard/RelativeTime';

describe('businessInitials', () => {
  it('takes the first letter of the first two words', () => {
    expect(businessInitials('Kaap Coffee Co.')).toBe('KC');
    expect(businessInitials('levers and locks')).toBe('LA');
    expect(businessInitials('Zeeder')).toBe('Z');
  });

  it('skips punctuation and keeps letters outside English', () => {
    expect(businessInitials('  & Élan Studio ')).toBe('ÉS');
    expect(businessInitials('(Acme)')).toBe('A');
  });
});

describe('relativeTimeLabel', () => {
  const now = Date.parse('2026-12-26T12:00:00Z');

  it('says how long ago a time was', () => {
    expect(relativeTimeLabel('2026-12-26T11:55:00Z', now, 'en')).toBe('5 minutes ago');
    expect(relativeTimeLabel('2026-12-26T09:00:00Z', now, 'en')).toBe('3 hours ago');
    expect(relativeTimeLabel('2026-12-25T12:00:00Z', now, 'en')).toBe('yesterday');
  });

  it('says now for the last minute and nothing for a bad time', () => {
    expect(relativeTimeLabel('2026-12-26T11:59:40Z', now, 'en')).toBe('this minute');
    expect(relativeTimeLabel('not a date', now, 'en')).toBe('');
  });
});
