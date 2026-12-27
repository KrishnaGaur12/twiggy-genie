import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

function key(secret: string) {
  if (secret.length < 32) throw new Error('BETTER_AUTH_SECRET must be at least 32 characters');
  return createHash('sha256').update('twiggy-pending-confirmation\0').update(secret).digest();
}

// Keep confirmation IDs out of database snapshots and tie ciphertext to its account.
export function sealConfirmation(token: string, userId: string, secret: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(secret), iv);
  cipher.setAAD(Buffer.from(userId, 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64url');
}

export function openConfirmation(sealed: string, userId: string, secret: string) {
  const data = Buffer.from(sealed, 'base64url');
  if (data.length < 29) throw new Error('Invalid pending confirmation');
  const cipher = createDecipheriv('aes-256-gcm', key(secret), data.subarray(0, 12));
  cipher.setAAD(Buffer.from(userId, 'utf8'));
  cipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString('utf8');
}
