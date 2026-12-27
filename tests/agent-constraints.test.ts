import { describe, expect, test } from 'vitest';
import { isAffirmative, mergeConstraints } from '../packages/agent/src/constraints';

describe('explicit confirmation', () => {
  test.each(['yes', 'YES!', 'confirm', 'go ahead', 'haan ji', 'kar do', 'theek hai', 'order kar do', 'bhej do'])('%s is accepted', input => {
    expect(isAffirmative(input)).toBe(true);
  });
  test.each(['yes but make it two', 'haan ji but extra spicy', 'yesterday', 'yes, change the address', 'no', ''])('%s cannot place', input => {
    expect(isAffirmative(input)).toBe(false);
  });
});

describe('persistent constraints', () => {
  test('collects money, ETA and allergies from a single turn', () => {
    expect(mergeConstraints({ allergens: [] }, 'spicy under ₹300 in 30 minutes, no peanuts')).toEqual({
      maxTotal: 300, maxEtaMinutes: 30, allergens: ['peanut']
    });
  });
  test('later turns can tighten but not erase or weaken constraints', () => {
    const first = mergeConstraints({ allergens: [] }, 'under 300 without milk');
    const second = mergeConstraints(first, 'under 500, no peanuts');
    expect(second).toEqual({ maxTotal: 300, maxEtaMinutes: undefined, allergens: ['dairy', 'peanut'] });
  });
  test('a time-only limit is not mistaken for a budget', () => {
    expect(mergeConstraints({ allergens: [] }, 'under 30 minutes')).toEqual({
      maxTotal: undefined, maxEtaMinutes: 30, allergens: []
    });
  });
});
