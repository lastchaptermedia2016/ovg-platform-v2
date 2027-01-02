import { describe, expect, it } from 'vitest';
import {
  CHECKOUT_CURRENCY,
  PLAN_CURRENCIES,
  PLAN_USAGE_NOTE,
  WIDGET_PLANS,
  assistantsAndWebsitesLine,
  formatPlanCount,
  formatPlanPrice,
  lowestMonthlyPrice,
} from '../widget-plans';

/** Intl uses non-breaking spaces in some locales; compare on plain spaces. */
const plain = (value: string) => value.replace(/[\u00a0\u202f]/g, ' ');

describe('WIDGET_PLANS', () => {
  it('has unique plan ids in ascending price order', () => {
    const ids = WIDGET_PLANS.map((plan) => plan.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const currency of PLAN_CURRENCIES) {
      const prices = WIDGET_PLANS.map((plan) => plan.monthlyPriceMinor[currency]);
      expect([...prices].sort((a, b) => a - b)).toEqual(prices);
    }
  });

  it('holds whole, positive prices in every currency', () => {
    for (const plan of WIDGET_PLANS) {
      for (const currency of PLAN_CURRENCIES) {
        const price = plan.monthlyPriceMinor[currency];
        expect(Number.isInteger(price) && price > 0).toBe(true);
      }
    }
  });

  it('holds the agreed monthly prices', () => {
    const byId = Object.fromEntries(WIDGET_PLANS.map((plan) => [plan.id, plan.monthlyPriceMinor]));
    expect(byId).toEqual({
      starter: { ZAR: 49900, USD: 2900 },
      growth: { ZAR: 129900, USD: 6900 },
      pro: { ZAR: 299900, USD: 15900 },
      agency: { ZAR: 699900, USD: 37900 },
    });
  });

  it('sells checkout in rand', () => {
    expect(CHECKOUT_CURRENCY).toBe('ZAR');
  });
});

describe('formatPlanPrice', () => {
  it('drops cents on whole prices', () => {
    expect(plain(formatPlanPrice(49900, 'ZAR'))).toBe('R 499');
    expect(plain(formatPlanPrice(129900, 'ZAR'))).toBe('R 1 299');
    expect(formatPlanPrice(2900, 'USD')).toBe('$29');
  });

  it('keeps cents when the price has them', () => {
    expect(formatPlanPrice(2950, 'USD')).toBe('$29.50');
  });

  it('rejects amounts that are not whole minor units', () => {
    expect(() => formatPlanPrice(49.5, 'ZAR')).toThrow(RangeError);
    expect(() => formatPlanPrice(-1, 'ZAR')).toThrow(RangeError);
  });
});

describe('lowestMonthlyPrice and formatPlanCount', () => {
  it('finds the entry price', () => {
    expect(lowestMonthlyPrice('ZAR')).toBe(49900);
    expect(lowestMonthlyPrice('USD')).toBe(2900);
  });

  it('groups thousands the same way as the checkout prices', () => {
    expect(plain(formatPlanCount(15000))).toBe('15 000');
  });
});

describe('assistantsAndWebsitesLine', () => {
  it('reads each plan as assistants on websites, in one line', () => {
    const byId = Object.fromEntries(
      WIDGET_PLANS.map((plan) => [plan.id, assistantsAndWebsitesLine(plan.allowances)]),
    );
    expect(byId).toEqual({
      starter: '1 assistant on 1 website',
      growth: '1 assistant on up to 2 websites',
      pro: '1 assistant on up to 5 websites',
      agency: '10 assistants (one per client), each on up to 2 websites',
    });
  });

  it('covers several assistants on one website each', () => {
    expect(assistantsAndWebsitesLine({ widgets: 3, websitesPerWidget: 1 })).toBe('3 assistants (one per client), each on 1 website');
  });

  it('rejects counts below one or not whole', () => {
    expect(() => assistantsAndWebsitesLine({ widgets: 0, websitesPerWidget: 1 })).toThrow(RangeError);
    expect(() => assistantsAndWebsitesLine({ widgets: 1, websitesPerWidget: 1.5 })).toThrow(RangeError);
  });
});

describe('PLAN_USAGE_NOTE', () => {
  it('says usage is counted per conversation', () => {
    expect(PLAN_USAGE_NOTE).toBe('We count conversations, not messages.');
  });
});
