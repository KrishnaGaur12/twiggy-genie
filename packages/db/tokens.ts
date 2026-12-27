import { createHash, randomBytes } from 'node:crypto';
import { Pool } from 'pg';
import { z } from 'zod';
import { preferences } from '../core/src/menu';
import { restrictions } from '../core/src/policy';
import { searchInput } from '../core/src/search';

let shared: Pool | undefined;
let chatPool: Pool | undefined;

// Long-running agent turns must not consume the connections used by their HTTP MCP calls.
export function chatDatabase() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL required');
  return chatPool ??= new Pool({ connectionString, max: 2, connectionTimeoutMillis: 5000 });
}

export function database() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL required');
  return shared ??= new Pool({ connectionString, max: 6, connectionTimeoutMillis: 5000 });
}

export const evalInput = preferences.extend({
  diet: z.string().trim().toLowerCase().pipe(searchInput.shape.diet),
  city: preferences.shape.city.default('Bengaluru'),
  allergens: preferences.shape.allergens.default([]),
  budget: z.int32().nonnegative().optional()
});
const digest = (value: string) => createHash('sha256').update(value).digest('hex');

export async function allowRequest(pool: Pool, scope: string, key: string, limit: number) {
  const result = await pool.query(
    `INSERT INTO request_windows(bucket,window_start,hits) VALUES ($1,date_trunc('minute',now()),1)
     ON CONFLICT(bucket) DO UPDATE SET window_start=excluded.window_start,
     hits=CASE WHEN request_windows.window_start=excluded.window_start THEN request_windows.hits+1 ELSE 1 END
     RETURNING hits`, [scope + ':' + digest(key)]);
  return result.rows[0].hits <= limit;
}

export async function issueToken(pool: Pool, input: z.output<typeof evalInput>) {
  const token = 'twg_' + randomBytes(32).toString('base64url');
  const { excluded, unverified } = restrictions(input.allergens);
  await pool.query(
    `WITH fresh AS (
       INSERT INTO eval_users(city,diet,allergens,default_budget) VALUES ($1,$2,$3,$4) RETURNING id
     ) INSERT INTO access_tokens(token_hash,user_id,expires_at) SELECT $5,id,now()+interval '7 days' FROM fresh`,
    [input.city, input.diet, [...excluded, ...unverified], input.budget ?? null, digest(token)]);
  return { token };
}

export async function authenticate(pool: Pool, header: string | null) {
  const token = /^Bearer (twg_[A-Za-z0-9_-]{43})$/i.exec(header ?? '')?.[1];
  if (!token) return null;
  const { rows } = await pool.query(
    `SELECT u.id,u.city,u.diet,u.allergens,u.default_budget,t.expires_at FROM access_tokens t
     JOIN eval_users u ON t.user_id=u.id
     WHERE t.token_hash=$1 AND t.revoked_at IS NULL AND t.expires_at > now()`, [digest(token)]);
  let row = rows[0];
  if (!row) {
    const tokenRecord = await pool.query(
      'SELECT user_id, expires_at FROM account_tokens WHERE token_hash=$1 AND revoked_at IS NULL AND expires_at > now()',
      [digest(token)]
    );
    if (!tokenRecord.rowCount) return null;
    const account = await pool.query(
      'SELECT user_id AS id, city, diet, allergens, default_budget, address_line FROM user_profiles WHERE user_id=$1',
      [tokenRecord.rows[0].user_id]
    );
    if (account.rowCount) row = { ...account.rows[0], expires_at: tokenRecord.rows[0].expires_at };
  }
  if (!row) return null;
  return {
    userId: row.id as string, expiresAt: Math.floor(row.expires_at.getTime() / 1000),
    profile: { city: row.city as string, diet: preferences.shape.diet.parse(row.diet),
      allergens: row.allergens as string[],
      default_budget: row.default_budget as number | null, address_line: row.address_line ?? ('Evaluation address, ' + row.city) }
  };
}
export type Identity = NonNullable<Awaited<ReturnType<typeof authenticate>>>;
