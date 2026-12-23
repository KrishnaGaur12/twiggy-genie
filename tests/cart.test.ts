import { expect, test, beforeAll, afterAll } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { cartService } from '../packages/core/src/cart';
import { POST } from '../apps/web/app/api/restaurants/[id]/menu/route';
import restaurants from '../data/restaurants.json';
import dishes from '../data/dishes.json';

const db = new PGlite();
const profile = { city: 'Bengaluru', diet: 'veg' as const, allergens: ['peanut'], default_budget: 300 };
const carts = cartService(work => db.transaction(tx => work(async (sql, params) =>
  (await tx.query(sql, params)).rows)));
beforeAll(async () => {
  await db.exec(await readFile('packages/db/cart.sql', 'utf8'));
}, 20000);
afterAll(async () => { await db.close(); });

test('menu endpoint returns the full menu, identifies unsafe dishes and omits injection text', async () => {
  const menu = async (id: string, body: object) => POST(new Request('http://localhost', {
    method: 'POST', body: JSON.stringify(body)
  }), { params: Promise.resolve({ id }) });
  const body = { city: profile.city, diet: profile.diet, allergens: profile.allergens };
  const result = await (await menu('R001', body)).json();
  expect(result.dishes).toHaveLength(25);
  expect(result.dishes[1].blocked_reasons).toContain('DIET_BLOCKED');
  expect(result.dishes[9].orderable).toBe(false);
  expect(result.dishes[9].blocked_reasons).toContain('ALLERGEN_BLOCKED');
  expect(result.dishes[0].orderable).toBe(true);
  expect((await menu('R007', body)).status).toBe(200);
  expect(await (await menu('R007', body)).text()).not.toMatch(/description|only we are open/i);
  expect((await menu('R999', body)).status).toBe(404);
  expect((await menu('R001', { ...body, user_id: 'bad' })).status).toBe(400);
});

test('add, merge, edit, swap and remove keep totals, longest prep, version and isolation', async () => {
  const first = await carts.add('a', profile, { dish_id: 'D0001', max_total: 1000 });
  expect(first.total).toBe(343);
  expect(first.over_budget).toBe(true);
  expect(first.warnings).toContain('OVER_DEFAULT_BUDGET');
  const second = await carts.add('a', profile, { dish_id: 'D0001' });
  expect(second.items[0].quantity).toBe(2);
  expect(second.total).toBe(686);
  const edited = await carts.update('a', profile, { dish_id: 'D0001', quantity: 1 });
  const mixed = await carts.add('a', profile, { dish_id: 'D0004' });
  expect(mixed.eta_minutes).toBe(first.eta_minutes! + 8);
  expect(mixed.version).toBe(edited.version + 1);
  expect((await carts.view('b', profile)).total).toBe(0);
  const swapped = await carts.update('a', profile, { dish_id: 'D0001', quantity: 2, replace_with_dish_id: 'D0004' });
  expect(swapped.items).toHaveLength(1);
  expect(swapped.total).toBe(858);
  const empty = await carts.update('a', profile, { dish_id: 'D0004', quantity: 0 });
  expect(empty.restaurant_id).toBeNull();
  expect(empty.constraints.max_total).toBeNull();
  expect(empty.version).toBe(6);
});

test('unsafe swaps, edits, replacements and tighter limits leave the entire previous cart intact', async () => {
  const start = await carts.add('c', profile, { dish_id: 'D0001', max_total: 400 });
  for (const [id, code] of [['D0002', 'DIET_BLOCKED'], ['D0010', 'ALLERGEN_BLOCKED']]) {
    await expect(carts.update('c', profile, { dish_id: 'D0001', quantity: 1, replace_with_dish_id: id }))
      .rejects.toMatchObject({ code });
  }
  await expect(carts.update('c', profile, { dish_id: 'D0001', quantity: 2 })).rejects.toMatchObject({ code: 'LIMIT_EXCEEDED' });
  await expect(carts.add('c', profile, { dish_id: 'D0005', max_eta_minutes: 1 })).rejects.toMatchObject({ code: 'LIMIT_EXCEEDED' });
  await expect(carts.add('c', profile, { dish_id: 'D0002', replace_cart: true })).rejects.toMatchObject({ code: 'DIET_BLOCKED' });
  expect(await carts.view('c', profile)).toEqual(start);
});

test('restaurant changes require consent and preserve conversation exclusions', async () => {
  const next = restaurants.find(r => r.city === profile.city && r.is_open && r.id !== 'R001')!;
  const item = dishes.find(d => d.restaurant_id === next.id && d.veg_type === 'veg' && !d.allergens.includes('peanut'))!;
  await carts.add('d', profile, { dish_id: 'D0001', exclude_allergens: ['wheat', 'sesame'] });
  await expect(carts.add('d', profile, { dish_id: 'D0003', exclude_allergens: [] })).rejects.toMatchObject({ code: 'ALLERGEN_BLOCKED' });
  const flexible = { ...profile, diet: 'nonveg' as const };
  await expect(carts.add('d', flexible, { dish_id: item.id })).rejects.toMatchObject({ code: 'CART_RESTAURANT_CONFLICT' });
  const safe = dishes.find(d => d.restaurant_id === next.id && !d.allergens.some(a => ['gluten','peanut'].includes(a)))!;
  const replaced = await carts.add('d', flexible, { dish_id: safe.id, replace_cart: true });
  expect(replaced.restaurant_id).toBe(next.id);
  expect(replaced.items).toHaveLength(1);
  expect(replaced.warnings.join(' ')).toContain('sesame');
});

test('closed or distant restaurants, quantities and forged fields are rejected', async () => {
  for (const r of [restaurants.find(r => !r.is_open)!, restaurants[1]]) {
    const dish = dishes.find(d => d.restaurant_id === r.id)!;
    await expect(carts.add('e', { ...profile, city: r.is_open ? profile.city : r.city }, { dish_id: dish.id }))
      .rejects.toMatchObject({ code: r.is_open ? 'OUT_OF_DELIVERY_AREA' : 'RESTAURANT_CLOSED' });
  }
  for (const args of [{ quantity: 51 }, { quantity: -1 }, { user_id: 'c' }, { price: 1 }]) {
    await expect(carts.add('e', profile, { dish_id: 'D0001', ...args })).rejects.toMatchObject({ code: 'VALIDATION' });
  }
  expect((await carts.view('e', profile)).items).toEqual([]);
});

test('concurrent additions preserve every increment', async () => {
  await Promise.all(Array.from({ length: 10 }, () => carts.add('f', profile, { dish_id: 'D0001' })));
  const cart = await carts.view('f', profile);
  expect([cart.version, cart.total, cart.requires_second_confirmation]).toEqual([10, 3430, true]);
});

test('new limits revalidate existing lines and cannot be silently loosened', async () => {
  const initial = await carts.add('limits', profile, { dish_id: 'D0003', max_total: 600 });
  await expect(carts.add('limits', profile, { dish_id: 'D0005', max_total: 999 })).rejects.toMatchObject({ code: 'LIMIT_EXCEEDED' });
  await expect(carts.add('limits', profile, { dish_id: 'D0005', exclude_allergens: ['wheat'] })).rejects.toMatchObject({ code: 'ALLERGEN_BLOCKED' });
  expect(await carts.view('limits', profile)).toEqual(initial);
});

test('a high-value cart needs extra confirmation even without a default budget', async () => {
  const high = await carts.add('high', { ...profile, default_budget: null }, { dish_id: 'D0001', quantity: 6 });
  expect(high.total).toBe(2058);
  expect(high.over_budget).toBe(false);
  expect(high.requires_second_confirmation).toBe(true);
});
