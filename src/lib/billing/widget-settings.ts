import { z } from 'zod';
import { supabaseAdmin } from '@/lib/supabase/admin';

/**
 * Cost limits for every public widget turn, read from platform_settings.
 *
 * Every number lives in the database (migration 20261224190000_usage_caps),
 * never in code, so a limit changes with one UPDATE and no deploy. A missing
 * or malformed row is a configuration error: the widget refuses to answer
 * rather than run without its limits.
 */

/** The reasoning effort values the installed groq-sdk accepts for gpt-oss. */
export const REASONING_EFFORTS = ['low', 'medium', 'high'] as const;
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];

export interface WidgetCostSettings {
  /** Most characters of knowledge base sent with one turn. */
  kbCharBudget: number;
  /** How many earlier messages of the thread go with a turn. */
  historyMessages: number;
  reasoningEffort: ReasoningEffort;
  /** The model every widget turn uses; always one of the allowed list. */
  model: string;
}

export class WidgetSettingsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WidgetSettingsError';
  }
}

export const WIDGET_SETTING_KEYS = [
  'widget_kb_char_budget',
  'widget_history_messages',
  'widget_reasoning_effort',
  'widget_model',
] as const;

const wholeNumber = z.number().int().min(0);

const ModelSettingSchema = z
  .object({
    model: z.string().min(1),
    allowed: z.array(z.string().min(1)).min(1),
  })
  .refine((value) => value.allowed.includes(value.model), {
    message: 'widget_model.model is not in widget_model.allowed',
  });

/** Checks the raw platform_settings values; throws WidgetSettingsError naming the bad key. */
export function parseWidgetCostSettings(values: ReadonlyMap<string, unknown>): WidgetCostSettings {
  const read = <T>(key: (typeof WIDGET_SETTING_KEYS)[number], schema: z.ZodType<T>): T => {
    if (!values.has(key)) {
      throw new WidgetSettingsError(`platform_settings.${key} is not set`);
    }
    const parsed = schema.safeParse(values.get(key));
    if (!parsed.success) {
      const detail = parsed.error.issues[0]?.message ?? 'invalid value';
      throw new WidgetSettingsError(`platform_settings.${key} is invalid: ${detail}`);
    }
    return parsed.data;
  };

  const kbCharBudget = read('widget_kb_char_budget', wholeNumber);
  const historyMessages = read('widget_history_messages', wholeNumber);
  const reasoningEffort = read('widget_reasoning_effort', z.enum(REASONING_EFFORTS));
  const model = read('widget_model', ModelSettingSchema).model;
  return { kbCharBudget, historyMessages, reasoningEffort, model };
}

const SettingRowsSchema = z.array(z.object({ key: z.string(), value: z.unknown() }));

/** Loads the widget cost limits. Server only. */
export async function loadWidgetCostSettings(): Promise<WidgetCostSettings> {
  const { data, error } = await supabaseAdmin
    .from('platform_settings')
    .select('key, value')
    .in('key', [...WIDGET_SETTING_KEYS]);
  if (error) {
    throw new WidgetSettingsError(`platform_settings could not be read: ${error.message}`);
  }
  const values = new Map<string, unknown>();
  const rows = SettingRowsSchema.safeParse(data ?? []);
  if (!rows.success) {
    throw new WidgetSettingsError('platform_settings returned an unexpected shape');
  }
  for (const row of rows.data) {
    values.set(row.key, row.value);
  }
  return parseWidgetCostSettings(values);
}
