import { expect, test, beforeAll, afterAll } from 'vitest';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { cartService, type Transaction } from '../packages/core/src/cart';
import { orderService } from '../packages/core/src/orders';
import { dishesById, places } from '../packages/core/src/catalogue';

const db = new PGlite();
const transaction: Transaction = work => db.transaction(tx =>
  work(async (sql, params) => (await tx.query(sql, params)).rows));
const carts = cartService(transaction);
const orders = orderService(transaction, 1);
const profile = { city: 'Bengaluru', address_line: 'Test address', diet: 'veg' as const, allergens: [] };
const line = { dish_id: 'D0001' };
beforeAll(async () => {
  for (const name of ['cart', 'orders']) await db.exec(await readFile('packages/db/' + name + '.sql', 'utf8'));
}, 30000);
afterAll(async () => { await db.close(); });

async function preview(user: string) {
  await carts.add(user, profile, line);
  const { confirmation_id } = await orders.preview(user, profile);
  return { confirmation_id };
}

async function place(user: string) {
  const result = await orders.place(user, profile, await preview(user));
  if (result.status !== 'placed') throw Error('Unexpected step-up');
  return result.order;
}

test('empty, forged, expired and cross-user confirmations cannot place orders', async () => {
  await expect(orders.preview('empty', profile)).rejects.toMatchObject({ code: 'CART_EMPTY' });
  const token = await preview('owner');
  const { rows } = await db.query<{ token_hash: string }>("SELECT token_hash FROM confirmations WHERE user_id='owner'");
  expect(rows[0].token_hash).toMatch(/^[a-f0-9]{64}$/);
  for (const input of [{}, { confirmation_id: 'x'.repeat(43) }, { ...token, address: 'elsewhere' }]) {
    await expect(orders.place('owner', profile, input)).rejects.toMatchObject({ code: 'CONFIRMATION_INVALID' });
  }
  await expect(orders.place('other', profile, token)).rejects.toMatchObject({ code: 'CONFIRMATION_INVALID' });
  await db.exec("UPDATE confirmations SET expires_at=clock_timestamp() WHERE user_id='owner'");
  await expect(orders.place('owner', profile, token)).rejects.toMatchObject({ code: 'CONFIRMATION_EXPIRED' });
  await expect(orders.track('owner')).rejects.toMatchObject({ code: 'NOT_FOUND' });
});

test('cart edits, including edit then revert, invalidate the preview', async () => {
  const token = await preview('edit');
  for (const quantity of [2, 1, 0]) {
    await carts.update('edit', profile, { ...line, quantity });
    await expect(orders.place('edit', profile, token)).rejects.toMatchObject({ code: 'CART_CHANGED' });
  }
});

test('placement checks live safety, price and address, then preserves immutable lines', async () => {
  const token = await preview('recheck');
  const dish = dishesById.get(line.dish_id)!;
  const restaurant = places.get(dish.restaurant_id)!;
  const price = dish.price;
  try {
    restaurant.is_open = false;
    await expect(orders.place('recheck', profile, token)).rejects.toMatchObject({ code: 'RESTAURANT_CLOSED' });
    restaurant.is_open = true;
    await expect(orders.place('recheck', { ...profile, diet: 'jain' }, token)).rejects.toMatchObject({ code: 'DIET_BLOCKED' });
    await expect(orders.place('recheck', { ...profile, address_line: 'Other' }, token)).rejects.toMatchObject({ code: 'CART_CHANGED' });
    dish.price++;
    await expect(orders.place('recheck', profile, token)).rejects.toMatchObject({ code: 'CART_CHANGED' });
    dish.price = price;
    const result = await orders.place('recheck', profile, token);
    expect(result.status).toBe('placed');
    dish.price++;
    expect((await orders.track('recheck')).items[0].unit_price).toBe(price);
    expect((await carts.view('recheck', profile)).items).toHaveLength(0);
  } finally {
    restaurant.is_open = true;
    dish.price = price;
  }
});

test('preview hard cap blocks, profile budget and high value require a separate second token', async () => {
  const user = 'large';
  const shopper = { ...profile, default_budget: 300 };
  await carts.add(user, shopper, { ...line, quantity: 6 });
  await expect(orders.preview(user, shopper, { max_total: 2000 })).rejects.toMatchObject({ code: 'LIMIT_EXCEEDED' });
  const first = await orders.preview(user, shopper);
  expect(first.warnings).toEqual(['OVER_DEFAULT_BUDGET', 'HIGH_VALUE']);
  const token = { confirmation_id: first.confirmation_id };
  const next = await orders.place(user, shopper, token);
  if (next.status !== 'second_confirmation_required') throw Error('Missing second confirmation');
  expect(next.confirmation_id).not.toBe(token.confirmation_id);
  await expect(orders.track(user)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  await expect(orders.place(user, shopper, token)).rejects.toMatchObject({ code: 'CONFIRMATION_USED' });
  const second = { confirmation_id: next.confirmation_id };
  expect((await orders.place(user, shopper, second)).status).toBe('placed');
  const { order_id } = await orders.track(user);
  await expect(orders.place(user, shopper, second)).rejects.toMatchObject({ code: 'CONFIRMATION_USED', order_id });
});

test('cancellation is final and order reads and writes are scoped to the owner', async () => {
  const { order_id } = await place('cancel');
  const input = { order_id };
  await expect(orders.cancel('other', input)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  await expect(orders.track('other', input)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  const cancelled = await orders.cancel('cancel', input);
  expect(cancelled.status).toBe('CANCELLED');
  expect((await orders.track('cancel')).events).toEqual(cancelled.events);
  await expect(orders.cancel('cancel', input)).rejects.toMatchObject({ code: 'NOT_CANCELLABLE' });
});

test('late reads backfill exactly once at scheduled timestamps using the saved speed', async () => {
  const { order_id } = await place('late');
  await db.query("UPDATE orders SET placed_at=clock_timestamp()-interval '110 seconds', sim_speed=2 WHERE id=$1", [order_id]);
  await db.query('DELETE FROM order_events WHERE order_id=$1', [order_id]);
  const restarted = orderService(transaction, 1);
  const order = await restarted.track('late');
  expect(order.status).toBe('DELIVERED');
  expect(order.events.map(e => Date.parse(e.at) - Date.parse(order.placed_at))).toEqual([0,7500,30000,60000,105000]);
  expect((await restarted.track('late')).events).toEqual(order.events);
  expect((await db.query('SELECT * FROM order_events WHERE order_id=$1', [order_id])).rows).toHaveLength(5);
  await expect(restarted.cancel('late', { order_id })).rejects.toMatchObject({ code: 'NOT_CANCELLABLE' });
});

test.each([
  [2000, 2000, false],
  [2001, 3000, true],
  [300, 299, true]
] as const)('total %i and budget %i apply strict thresholds', async (price, budget, required) => {
  const dish = dishesById.get(line.dish_id)!;
  const original = dish.price;
  const user = 'threshold-' + price;
  const shopper = { ...profile, default_budget: budget };
  try {
    dish.price = price;
    await carts.add(user, shopper, line);
    const info = await orders.preview(user, shopper, { max_total: price });
    expect(info.requires_second_confirmation).toBe(required);
    const result = await orders.place(user, shopper, { confirmation_id: info.confirmation_id });
    expect(result.status).toBe(required ? 'second_confirmation_required' : 'placed');
  } finally {
    dish.price = original;
  }
});

test('two stages are both bound to the cart version and do not allow bypassing a cap', async () => {
  const user = 'step-up-edit';
  const shopper = { ...profile, default_budget: 200 };
  const first = await preview(user);
  const stage = await orders.preview(user, shopper, { max_total: 400 });
  const second = await orders.place(user, shopper, { confirmation_id: stage.confirmation_id });
  if (second.status !== 'second_confirmation_required') throw Error('Expected second confirmation');
  await carts.update(user, shopper, { ...line, quantity: 2 });
  for (const input of [first, { confirmation_id: second.confirmation_id }]) {
    await expect(orders.place(user, shopper, input)).rejects.toMatchObject({ code: 'CART_CHANGED' });
  }
  await expect(orders.track(user)).rejects.toMatchObject({ code: 'NOT_FOUND' });
});

test('an accepted order can still be cancelled, and latest tracking returns the newer order', async () => {
  const user = 'accepted';
  const earlier = await place(user);
  const later = await place(user);
  expect((await orders.track(user)).order_id).toEqual(later.order_id);
  const input = { order_id: earlier.order_id };
  await db.query("UPDATE orders SET placed_at=clock_timestamp()-interval '20 seconds' WHERE id=$1", [earlier.order_id]);
  await db.query("UPDATE order_events SET at=(SELECT placed_at FROM orders WHERE id=$1) WHERE order_id=$1", [earlier.order_id]);
  const stopped = await orders.cancel(user, input);
  expect(stopped.events.map(e => e.status)).toEqual(['PLACED', 'ACCEPTED', 'CANCELLED']);
  expect((await orders.track(user, input)).events).toEqual(stopped.events);
});
