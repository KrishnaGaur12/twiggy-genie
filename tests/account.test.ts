import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Pool } from 'pg';
import { betterAuth } from 'better-auth';
import { getMigrations } from 'better-auth/db/migration';
import { afterAll, beforeAll, expect, test } from 'vitest';

const connectionString = process.env.TEST_DATABASE_URL;
const schema = 'account_' + randomUUID().replaceAll('-', '');
const origin = 'http://localhost:3000';
const secret = 'a-local-test-secret-with-over-32-characters';
let pool: Pool;
let shared: Pool;
let getAuth: typeof import('../apps/web/lib/auth').getAuth;
let profile: typeof import('../apps/web/app/api/profile/route');
let tokens: typeof import('../apps/web/app/api/tokens/route');
let authenticate: typeof import('../packages/db/tokens').authenticate;

beforeAll(async () => {
  if (!connectionString) return;
  const admin = new Pool({ connectionString });
  await admin.query('CREATE SCHEMA ' + schema);
  await admin.end();
  const url = new URL(connectionString);
  url.searchParams.set('options', '-c search_path=' + schema);
  pool = new Pool({ connectionString: url.toString() });
  process.env.DATABASE_URL = url.toString();
  process.env.BETTER_AUTH_SECRET = secret;
  process.env.APP_URL = origin;
  await pool.query(await readFile('packages/db/tokens.sql', 'utf8'));
  const auth = betterAuth({
    database: pool, secret, baseURL: origin,
    emailAndPassword: { enabled: true, minPasswordLength: 8 },
    advanced: { database: { generateId: 'uuid' } }
  });
  await (await getMigrations(auth.options)).runMigrations();
  await pool.query(await readFile('packages/db/profiles.sql', 'utf8'));
  await pool.query(await readFile('packages/db/chat.sql', 'utf8'));
  const authModule = await import('../apps/web/lib/auth');
  const databaseModule = await import('../packages/db/tokens');
  getAuth = authModule.getAuth;
  shared = databaseModule.database();
  authenticate = databaseModule.authenticate;
  profile = await import('../apps/web/app/api/profile/route');
  tokens = await import('../apps/web/app/api/tokens/route');
}, 30000);

afterAll(async () => {
  if (!connectionString) return;
  await shared?.end();
  await pool?.end();
  const admin = new Pool({ connectionString });
  try { await admin.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); }
  finally { await admin.end(); }
});

test.skipIf(!connectionString)('accounts have isolated profiles and tokens use the current saved restrictions', async () => {
  async function signup() {
    const response = await getAuth().handler(new Request(origin + '/api/auth/sign-up/email', {
      method: 'POST', headers: { origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Test', email: randomUUID() + '@example.invalid', password: 'TestPassword123!' })
    }));
    expect(response.status).toBe(200);
    return response.headers.get('set-cookie')!.split(';')[0];
  }
  const a = await signup();
  const b = await signup();
  const preferences = { city: 'Bengaluru', diet: 'veg', allergens: ['peanut'],
    address_line: 'Example address', budget: 500 };
  const request = (cookie: string, body: object, customOrigin = origin) =>
    new Request(origin + '/api/profile', { method: 'PUT',
      headers: { origin: customOrigin, cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  expect((await profile.PUT(request(a, preferences))).status).toBe(200);
  expect((await profile.PUT(request(a, preferences, 'https://untrusted.invalid'))).status).toBe(403);
  expect((await profile.GET(new Request(origin + '/api/profile'))).status).toBe(401);
  const other = await profile.GET(new Request(origin + '/api/profile', { headers: { cookie: b } }));
  expect((await other.json()).profile).toBeNull();
  const issued = await tokens.POST(new Request(origin + '/api/tokens', { method: 'POST', headers: { origin, cookie: a } }));
  expect(issued.status).toBe(200);
  const { token } = await issued.json();
  expect((await authenticate(pool, 'Bearer ' + token))?.profile.address_line).toBe('Example address');
  await profile.PUT(request(a, { ...preferences, allergens: ['peanut', 'gluten'] }));
  expect((await authenticate(pool, 'Bearer ' + token))?.profile.allergens).toEqual(['peanut', 'gluten']);
}, 30000);
