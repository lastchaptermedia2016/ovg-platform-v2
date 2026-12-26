/**
 * The chat widget's opening greeting: the one the client set in the console,
 * or the standard one when they have set none. The widget shows it as the
 * assistant's first message, and the chat route gives it to the model as
 * that first message, so both read the same text from one rule.
 */

export const DEFAULT_WIDGET_GREETING = 'Hi there! How can I help you today?';

/** A configured greeting, trimmed, or the standard one for a missing or blank value. */
export function resolveWidgetGreeting(greeting: unknown): string {
  return typeof greeting === 'string' && greeting.trim() ? greeting.trim() : DEFAULT_WIDGET_GREETING;
}

/** The greeting from a tenant's widget_config (its top-level greeting key). */
export function widgetGreetingFromConfig(widgetConfig: unknown): string {
  const config =
    widgetConfig && typeof widgetConfig === 'object' && !Array.isArray(widgetConfig)
      ? (widgetConfig as Record<string, unknown>)
      : null;
  return resolveWidgetGreeting(config?.greeting);
}

type ModelTurn = { role: 'user' | 'assistant'; content: string };

/**
 * The thread history as the model should see it. A new thread starts with the
 * greeting the visitor was shown, as the assistant's first message, so the
 * model carries the conversation on instead of introducing itself again.
 */
export function historyWithGreeting(history: ModelTurn[], greeting: string): ModelTurn[] {
  return history.length === 0 ? [{ role: 'assistant', content: greeting }] : history;
}
