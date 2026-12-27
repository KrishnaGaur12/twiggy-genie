import { betterAuth } from 'better-auth';
import { database } from '../../../packages/db/tokens';

export function getAuth() {
  const secret = process.env.BETTER_AUTH_SECRET;
  const baseURL = process.env.APP_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? 'https://' + process.env.VERCEL_PROJECT_PRODUCTION_URL
    : 'http://localhost:3000');

  if (!secret || secret.length < 32) {
    throw new Error('BETTER_AUTH_SECRET must be at least 32 characters');
  }

  const googleClientId = process.env.GOOGLE_CLIENT_ID;
  const googleClientSecret = process.env.GOOGLE_CLIENT_SECRET;

  return betterAuth({
    database: database(),
    baseURL,
    secret,
    emailAndPassword: { enabled: true, minPasswordLength: 8 },
    ...(googleClientId && googleClientSecret
      ? { socialProviders: { google: { clientId: googleClientId, clientSecret: googleClientSecret } } }
      : {}),
    advanced: { database: { generateId: 'uuid' } }
  });
}
