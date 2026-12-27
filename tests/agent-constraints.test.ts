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

test('an explicitly requested venue persists until another explicit venue is requested', () => {
 const first=mergeConstraints({allergens:[]}, "Order from A Restaurant, whatever they recommend");
 expect(first.restaurantName).toBe('a restaurant');
 expect(mergeConstraints(first,'make it two').restaurantName).toBe('a restaurant');
 expect(mergeConstraints(first,'from B Cafe instead').restaurantName).toBe('b cafe');
});

test('cart references do not create restaurant restrictions and trailing preview instructions are excluded',()=>{
 expect(mergeConstraints({allergens:[]},'remove it from my cart').restaurantName).toBeUndefined();
 expect(mergeConstraints({allergens:[]},'one dosa from A Cafe and show me a preview.').restaurantName).toBe('a cafe');
});

test('explicit numbered dish requests persist and quantity edits update the constraint', () => {
  const first = mergeConstraints({ allergens: [] }, 'order 10 paneer biryanis for the office');
  expect(first).toMatchObject({ namedDish: 'paneer biryani', namedQuantity: 10 });
  expect(mergeConstraints(first, 'make it two')).toMatchObject({ namedDish: 'paneer biryani', namedQuantity: 2 });
  expect(mergeConstraints(first, 'swap it for something less spicy').namedDish).toBeUndefined();
  expect(mergeConstraints({ allergens: [] }, 'order two spicy veg dishes').namedDish).toBeUndefined();
  expect(mergeConstraints({ allergens: [] }, 'add one naan').namedDish).toBeUndefined();
});

test('recognizes suffix exclusions and named pairs', () => {
  expect(mergeConstraints({ allergens: [] }, 'jain food, gluten free')).toMatchObject({ diet: 'jain', allergens: ['gluten'] });
  expect(mergeConstraints({ allergens: [] }, 'dairy-free lunch').allergens).toEqual(['dairy']);
  expect(mergeConstraints({ allergens: [] }, 'chicken biryani for two')).toMatchObject({ namedDish: 'chicken biryani', namedQuantity: 2 });
  for (const request of ['light lunch for two', 'order pizza for two', 'table please for two']) {
    expect(mergeConstraints({ allergens: [] }, request).namedDish).toBeUndefined();
  }
});
