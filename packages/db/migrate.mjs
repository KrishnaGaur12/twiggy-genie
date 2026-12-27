import { readFile } from 'node:fs/promises';
import { Client } from 'pg';

if (!process.env.DATABASE_URL) throw Error('Set DATABASE_URL before running the migrations');
const client = new Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  await client.query('BEGIN');
  for (const file of ['cart.sql', 'orders.sql', 'tokens.sql', 'groups.sql']) {
    await client.query(await readFile(new URL(file, import.meta.url), 'utf8'));
  }
  await client.query('COMMIT');
  console.log('Applied cart, order, access token and shared group schemas.');
} catch (error) {
  await client.query('ROLLBACK');
  throw error;
} finally {
  await client.end();
}
