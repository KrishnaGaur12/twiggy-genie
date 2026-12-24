import { expect, test } from 'vitest';
import { statusAt } from '../packages/core/src/simulator';

test.each([
  [0, 'PLACED'], [14999, 'PLACED'], [15000, 'ACCEPTED'], [59999, 'ACCEPTED'],
  [60000, 'PREPARING'], [119999, 'PREPARING'], [120000, 'OUT_FOR_DELIVERY'],
  [209999, 'OUT_FOR_DELIVERY'], [210000, 'DELIVERED']
])('at %i ms status is %s', (ms, expected) => {
  expect(statusAt(0, null, ms, 1)).toBe(expected);
  expect(statusAt(100, null, 100 + ms / 2, 2)).toBe(expected);
});

test('cancellation stops the simulator permanently', () => {
  expect(statusAt(0, 18000, 500000, 1)).toBe('CANCELLED');
  expect(statusAt(0, 18000, 17000, 1)).toBe('ACCEPTED');
});
