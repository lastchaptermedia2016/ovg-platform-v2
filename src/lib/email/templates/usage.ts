import type { EmailContext } from './context';
import { formatCount, formatDate, type EmailLocale } from './format';

/** Matches the metric names in the usage_counters table (plan phase 4). */
export type UsageMetric = 'conversation' | 'voice_second';

export interface UsageEmailData extends EmailContext {
  planName: string;
  metric: UsageMetric;
  /** Used so far this period, in the metric's unit (voice is in seconds). */
  used: number;
  /** Included in the plan this period, in the metric's unit. */
  included: number;
  /** When the allowance resets (the end of the current billing period). */
  periodEnd: string | Date;
  /** The console's usage and billing page. */
  billingUrl: string;
}

export interface UsageFigures {
  /** "conversations" or "voice minutes". */
  unit: string;
  used: string;
  included: string;
  resetsOn: string;
}

function toDisplayUnits(metric: UsageMetric, value: number): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`Usage values must be zero or more, got ${value}`);
  }
  return metric === 'voice_second' ? Math.floor(value / 60) : Math.floor(value);
}

/** Converts raw counter values into the words the email shows; voice seconds become whole minutes. */
export function usageFigures(data: UsageEmailData, where: EmailLocale = data): UsageFigures {
  return {
    unit: data.metric === 'voice_second' ? 'voice minutes' : 'conversations',
    used: formatCount(toDisplayUnits(data.metric, data.used), where),
    included: formatCount(toDisplayUnits(data.metric, data.included), where),
    resetsOn: formatDate(data.periodEnd, where),
  };
}
