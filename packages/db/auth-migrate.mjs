import { readFile } from 'node:fs/promises';
import { betterAuth } from 'better-auth';
import { getMigrations } from 'better-auth/db/migration';
import { Pool } from 'pg';

if (!process.env.DATABASE_URL || !process.env.BETTER_AUTH_SECRET) {
  throw new Error('DATABASE_URL and BETTER_AUTH_SECRET are required');
}
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
try {
  const auth = betterAuth({
    database: pool,
    secret: process.env.BETTER_AUTH_SECRET,
    baseURL: process.env.APP_URL || 'http://localhost:3000',
    emailAndPassword: { enabled: true, minPasswordLength: 8 },
    advanced: { database: { generateId: 'uuid' } }
  });
  const migration = await getMigrations(auth.options);
  await migration.runMigrations();
  await pool.query(await readFile(new URL('./profiles.sql', import.meta.url), 'utf8'));
  await pool.query(await readFile(new URL('./chat.sql', import.meta.url), 'utf8'));
  console.log('Better Auth, profiles and account token schemas are ready.');
} finally {
  await pool.end();
}
