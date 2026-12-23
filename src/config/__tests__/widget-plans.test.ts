import { describe, expect, it } from 'vitest';
import {
  CHECKOUT_CURRENCY,
  PLAN_CURRENCIES,
  WIDGET_PLANS,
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
