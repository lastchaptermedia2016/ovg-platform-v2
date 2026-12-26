import { describe, expect, it } from 'vitest';
import {
  DEFAULT_WIDGET_GREETING,
  historyWithGreeting,
  resolveWidgetGreeting,
  widgetGreetingFromConfig,
} from '@/lib/widget/greeting';

describe('resolveWidgetGreeting', () => {
  it("uses the client's greeting, trimmed", () => {
    expect(resolveWidgetGreeting('  Hello, I am your receptionist  ')).toBe('Hello, I am your receptionist');
  });

  it('falls back to the standard greeting for a blank or missing one', () => {
    expect(resolveWidgetGreeting('')).toBe(DEFAULT_WIDGET_GREETING);
    expect(resolveWidgetGreeting('   ')).toBe(DEFAULT_WIDGET_GREETING);
    expect(resolveWidgetGreeting(undefined)).toBe(DEFAULT_WIDGET_GREETING);
    expect(resolveWidgetGreeting(42)).toBe(DEFAULT_WIDGET_GREETING);
  });
});

describe('widgetGreetingFromConfig', () => {
  it("reads widget_config's greeting", () => {
    expect(widgetGreetingFromConfig({ greeting: 'Welcome to Kaap Coffee' })).toBe('Welcome to Kaap Coffee');
    expect(widgetGreetingFromConfig({ greeting: '' })).toBe(DEFAULT_WIDGET_GREETING);
    expect(widgetGreetingFromConfig(null)).toBe(DEFAULT_WIDGET_GREETING);
  });
});

describe('historyWithGreeting', () => {
  it('starts a new thread with the greeting the visitor saw', () => {
    expect(historyWithGreeting([], 'Hi, how can I help?')).toEqual([{ role: 'assistant', content: 'Hi, how can I help?' }]);
  });

  it('leaves an existing thread as it is', () => {
    const history = [
      { role: 'user' as const, content: 'hello' },
      { role: 'assistant' as const, content: 'Hi! What can I do for you?' },
    ];
    expect(historyWithGreeting(history, 'Hi, how can I help?')).toBe(history);
  });
});
