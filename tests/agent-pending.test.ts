import { expect, test } from 'vitest';
import { openConfirmation, sealConfirmation } from '../packages/agent/src/pending';

const secret = 'test-secret-123456789012345678901234567';

test('confirmation ciphertext is random, bound to its owner, and cannot be tampered with', () => {
  const token = 'a'.repeat(43);
  const first = sealConfirmation(token, 'user-a', secret);
  expect(first).not.toContain(token);
  expect(first).not.toBe(sealConfirmation(token, 'user-a', secret));
  expect(openConfirmation(first, 'user-a', secret)).toBe(token);
  expect(() => openConfirmation(first, 'user-b', secret)).toThrow();
  const corrupt = Buffer.from(first, 'base64url');
  corrupt[corrupt.length - 1] ^= 1;
  expect(() => openConfirmation(corrupt.toString('base64url'), 'user-a', secret)).toThrow();
});
