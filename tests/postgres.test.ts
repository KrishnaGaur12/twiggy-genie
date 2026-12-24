import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { Pool } from 'pg';
import { postgresCart, postgresTransaction } from '../packages/db/cart';
import { orderService } from '../packages/core/src/orders';

// Use a disposable test schema only. Never default to the application's DATABASE_URL.
const url = process.env.TEST_DATABASE_URL;
const schema = 'test_' + randomUUID().replaceAll('-', '');
const pool = new Pool({ connectionString: url, max: 24, options: '-c search_path=' + schema,
  connectionTimeoutMillis: 5000, statement_timeout: 12000 });
const profile = { city: 'Bengaluru', address_line: 'Test address', diet: 'veg' as const, allergens: [] };
const carts = postgresCart(pool);
const orders = orderService(postgresTransaction(pool), 1);

beforeAll(async () => {
  if (!url) return;
  await pool.query('CREATE SCHEMA ' + schema);
  for (const file of ['cart','orders']) await pool.query(await readFile('packages/db/' + file + '.sql', 'utf8'));
});
afterAll(async () => {
  try {
    if (url) await pool.query('DROP SCHEMA ' + schema + ' CASCADE');
  } finally {
    await pool.end();
  }
});

async function prepare(user: string) {
  await carts.add(user, profile, { dish_id: 'D0001' });
  const { confirmation_id } = await orders.preview(user, profile);
  return { confirmation_id };
}

test.skipIf(!url)('20 competing placements commit one order, one line and one initial event', async () => {
  const input = await prepare('race');
  const attempts = await Promise.allSettled(Array.from({ length: 20 }, () => orders.place('race', profile, input)));
  expect(attempts.filter(a => a.status === 'fulfilled')).toHaveLength(1);
  const order = await orders.track('race');
  for (const attempt of attempts) {
    if (attempt.status === 'rejected') {
      expect(attempt.reason).toMatchObject({ code: 'CONFIRMATION_USED', order_id: order.order_id });
    }
  }
  const { rows } = await pool.query(
    `SELECT o.id, i.dish_id, e.status FROM orders o JOIN order_items i ON i.order_id=o.id
     JOIN order_events e ON e.order_id=o.id WHERE o.user_id='race'`
  );
  expect(rows).toEqual([{ id: order.order_id, dish_id: 'D0001', status: 'PLACED' }]);
}, 20000);

test.skipIf(!url)('two independent previews of the same cart cannot both place', async () => {
  const first = await prepare('double');
  const { confirmation_id } = await orders.preview('double', profile);
  const results = await Promise.allSettled([first, { confirmation_id }].map(token =>
    orders.place('double', profile, token)));
  expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
  expect(results.find(r => r.status === 'rejected')?.reason).toMatchObject({ code: 'CART_CHANGED' });
});

test.skipIf(!url)('cancellation waiting for a row lock crosses PREPARING and is rejected', async () => {
  const result = await orders.place('boundary', profile, await prepare('boundary'));
  if (result.status !== 'placed') throw Error('Missing order');
  const { order_id } = result.order;
  const blocker = await pool.connect();
  try {
    await blocker.query('BEGIN');
    await blocker.query('SELECT id FROM orders WHERE id=$1 FOR UPDATE', [order_id]);
    // Freeze the transaction start before the cutoff and ensure the cancel is queued.
    const pending = orders.cancel('boundary', { order_id }).catch(e => e);
    for (let i = 0; i < 100; i++) {
      const { rows } = await pool.query(
        'SELECT 1 FROM pg_stat_activity WHERE $1::int = ANY(pg_blocking_pids(pid))',
        [(await blocker.query('SELECT pg_backend_pid() AS pid')).rows[0].pid]
      );
      if (rows.length) break;
      if (i === 99) throw Error('Cancellation did not reach the row lock');
      await pool.query('SELECT pg_sleep(0.01)');
    }
    await blocker.query("UPDATE orders SET placed_at=clock_timestamp()-interval '59.8 seconds' WHERE id=$1", [order_id]);
    await blocker.query('SELECT pg_sleep(0.3)');
    await blocker.query('COMMIT');
    expect(await pending).toMatchObject({ code: 'NOT_CANCELLABLE' });
    const current = await orders.track('boundary');
    expect(current.status).toBe('PREPARING');
    expect(current.cancelled_at).toBeNull();
  } finally {
    await blocker.query('ROLLBACK');
    blocker.release();
  }
});

test.skipIf(!url)('a failed line insert rolls back order, confirmation and cart together', async () => {
  const input = await prepare('rollback');
  await pool.query("ALTER TABLE order_items ADD CONSTRAINT fail_test_insert CHECK (dish_id <> 'D0001') NOT VALID");
  try {
    await expect(orders.place('rollback', profile, input)).rejects.toMatchObject({ code: '23514' });
  } finally {
    await pool.query('ALTER TABLE order_items DROP CONSTRAINT fail_test_insert');
  }
  await expect(orders.track('rollback')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  expect((await carts.view('rollback', profile)).items).toHaveLength(1);
  expect((await orders.place('rollback', profile, input)).status).toBe('placed');
});
