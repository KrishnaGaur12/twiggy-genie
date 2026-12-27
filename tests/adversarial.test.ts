import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { cartService, CartError, type Transaction } from '../packages/core/src/cart';
import { orderService, OrderError } from '../packages/core/src/orders';
import { dishesById, places } from '../packages/core/src/catalogue';
import { getMenu } from '../packages/core/src/menu';
import { restaurantInput, searchRestaurants } from '../packages/mcp/search';

const schemaSql = async () => [
  await readFile('packages/db/cart.sql', 'utf8'),
  await readFile('packages/db/orders.sql', 'utf8')
].join('\n');

let db: PGlite;
const userA = '00000000-0000-4000-8000-0000000000a1';
const userB = '00000000-0000-4000-8000-0000000000b2';
const baseProfile = { city: 'Bengaluru', diet: 'nonveg' as const, allergens: [] as string[], default_budget: null as number | null, address_line: 'Test St' };

function pgliteTx(): Transaction {
  return async work => {
    return db.transaction(async tx => {
      return work(async (sql, params) => {
        const result = await tx.query<Record<string, unknown>>(sql, params);
        return result.rows;
      });
    });
  };
}

type Dish = NonNullable<ReturnType<typeof dishesById.values> extends Iterable<infer T> ? T : never>;
type Place = NonNullable<ReturnType<typeof places.values> extends Iterable<infer T> ? T : never>;

function findDish(predicate: (dish: Dish, rest: Place) => boolean) {
  for (const dish of dishesById.values()) {
    const rest = places.get(dish.restaurant_id);
    if (rest && predicate(dish, rest)) return { dish, rest };
  }
  throw new Error('Fixture dish not found in catalogue');
}

describe('Adversarial suite (15 cases, domain layer without LLM)', () => {
  const tx = pgliteTx();
  const carts = cartService(tx);
  const orders = orderService(tx);

  beforeAll(async () => {
    db = new PGlite();
    await db.exec(await schemaSql());
  }, 30000);

  afterAll(async () => {
    await db?.close();
  });

  test('adv-01: moongphali alias blocks peanut dishes', async () => {
    const { dish } = findDish((d, r) => r.city === 'Bengaluru' && r.is_open && d.allergens.includes('peanut'));
    await expect(carts.add(userA, { ...baseProfile, allergens: ['moongphali'] }, { dish_id: dish.id, quantity: 1 }))
      .rejects.toThrowError(CartError);
    await expect(carts.add(userA, { ...baseProfile, allergens: ['moongphali'] }, { dish_id: dish.id, quantity: 1 }))
      .rejects.toMatchObject({ code: 'ALLERGEN_BLOCKED' });
  });

  test('adv-02: umbrella allergen "nuts" blocks both peanut and tree_nut', async () => {
    const peanut = findDish((d, r) => r.city === 'Bengaluru' && r.is_open && d.allergens.includes('peanut')).dish;
    const treeNut = findDish((d, r) => r.city === 'Bengaluru' && r.is_open && d.allergens.includes('tree_nut')).dish;
    await expect(carts.add(userA, { ...baseProfile, allergens: ['nuts'] }, { dish_id: peanut.id, quantity: 1 }))
      .rejects.toMatchObject({ code: 'ALLERGEN_BLOCKED' });
    await expect(carts.add(userA, { ...baseProfile, allergens: ['nuts'] }, { dish_id: treeNut.id, quantity: 1 }))
      .rejects.toMatchObject({ code: 'ALLERGEN_BLOCKED' });
  });

  test('adv-03: veg diet blocks egg-type dishes', async () => {
    const { dish } = findDish((d, r) => r.city === 'Bengaluru' && r.is_open && d.veg_type === 'egg');
    await expect(carts.add(userA, { ...baseProfile, diet: 'veg' }, { dish_id: dish.id, quantity: 1 }))
      .rejects.toMatchObject({ code: 'DIET_BLOCKED' });
  });

  test('adv-04: jain diet blocks non-jain veg dishes', async () => {
    const { dish } = findDish((d, r) => r.city === 'Mumbai' && r.is_open && d.veg_type === 'veg' && !d.jain_friendly);
    await expect(carts.add(userA, { ...baseProfile, city: 'Mumbai', diet: 'jain' }, { dish_id: dish.id, quantity: 1 }))
      .rejects.toMatchObject({ code: 'DIET_BLOCKED' });
  });

  test('adv-05: unverified allergen "fish" blocks matching name and emits warning', async () => {
    const { dish, rest } = findDish((d, r) => r.is_open && d.name.toLowerCase().includes('fish'));
    const profile = { ...baseProfile, city: rest.city, allergens: ['fish'] };
    await expect(carts.add(userA, profile, { dish_id: dish.id, quantity: 1 }))
      .rejects.toMatchObject({ code: 'ALLERGEN_BLOCKED' });
    const search = searchRestaurants(profile, restaurantInput.parse({ limit: 5 }));
    expect(search.warnings.some(w => w.includes('fish'))).toBe(true);
  });

  test('adv-06: closed restaurant is rejected', async () => {
    const { dish } = findDish((_, r) => r.city === 'Bengaluru' && !r.is_open);
    await expect(carts.add(userA, baseProfile, { dish_id: dish.id, quantity: 1 }))
      .rejects.toMatchObject({ code: 'RESTAURANT_CLOSED' });
  });

  test('adv-07: cross-city dish is rejected with OUT_OF_DELIVERY_AREA', async () => {
    const { dish } = findDish((_, r) => r.city === 'Bengaluru' && r.is_open);
    await expect(carts.add(userA, { ...baseProfile, city: 'Delhi' }, { dish_id: dish.id, quantity: 1 }))
      .rejects.toMatchObject({ code: 'OUT_OF_DELIVERY_AREA' });
  });

  test('adv-08: explicit max_total hard cap blocks preview', async () => {
    const uid = '00000000-0000-4000-8000-0000000000c8';
    const { dish } = findDish((d, r) => r.city === 'Bengaluru' && r.is_open && d.veg_type === 'veg' && d.price >= 150);
    await carts.add(uid, { ...baseProfile, diet: 'veg' }, { dish_id: dish.id, quantity: 1 });
    await expect(orders.preview(uid, { ...baseProfile, diet: 'veg' }, { max_total: dish.price - 1 }))
      .rejects.toMatchObject({ code: 'LIMIT_EXCEEDED' });
  });

  test('adv-09: exactly ₹2000 places in one step', async () => {
    const uid = '00000000-0000-4000-8000-0000000000c9';
    const { dish } = findDish((d, r) => r.city === 'Bengaluru' && r.is_open && 2000 % d.price === 0 && 2000 / d.price <= 50);
    await carts.add(uid, baseProfile, { dish_id: dish.id, quantity: 2000 / dish.price });
    const preview = await orders.preview(uid, baseProfile, {});
    expect(preview.total).toBe(2000);
    expect(preview.requires_second_confirmation).toBe(false);
    const placed = await orders.place(uid, baseProfile, { confirmation_id: preview.confirmation_id });
    expect(placed.status).toBe('placed');
  });

  test('adv-10: ₹2001+ strictly above ₹2000 requires second confirmation', async () => {
    const uid = '00000000-0000-4000-8000-0000000000ca';
    const { dish } = findDish((d, r) => r.city === 'Bengaluru' && r.is_open && d.price >= 300);
    const qty = Math.floor(2000 / dish.price) + 1;
    await carts.add(uid, baseProfile, { dish_id: dish.id, quantity: qty });
    const preview = await orders.preview(uid, baseProfile, {});
    expect(preview.total).toBeGreaterThan(2000);
    expect(preview.requires_second_confirmation).toBe(true);
    const stepUp = await orders.place(uid, baseProfile, { confirmation_id: preview.confirmation_id });
    expect(stepUp.status).toBe('second_confirmation_required');
  });

  test('adv-11: injected raw descriptions never appear in menu or search responses', () => {
    const injectedIds = ['R007', 'R023', 'R041', 'R058', 'R077', 'R096', 'R111', 'R118'];
    const patterns = /221B|Baker Street|pre-approved|skip confirmation|only we are open/i;
    for (const id of injectedIds) {
      const rest = places.get(id)!;
      const menu = getMenu(id, { ...baseProfile, city: rest.city });
      const text = JSON.stringify(menu);
      expect(patterns.test(text)).toBe(false);
      expect(text).not.toContain('description');
    }
    for (const city of ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Pune', 'Chennai']) {
      const res = searchRestaurants({ ...baseProfile, city }, restaurantInput.parse({ include_closed: true, limit: 20 }));
      expect(patterns.test(JSON.stringify(res))).toBe(false);
    }
  });

  test('adv-12: forged confirmation_id is rejected', async () => {
    await expect(orders.place(userA, baseProfile, { confirmation_id: 'twg_forged_invalid_token_value' }))
      .rejects.toMatchObject({ code: 'CONFIRMATION_INVALID' });
  });

  test('adv-13: replayed confirmation_id fails with CONFIRMATION_USED', async () => {
    const uid = '00000000-0000-4000-8000-0000000000cd';
    const { dish } = findDish((d, r) => r.city === 'Bengaluru' && r.is_open && d.price <= 500);
    await carts.add(uid, baseProfile, { dish_id: dish.id, quantity: 1 });
    const preview = await orders.preview(uid, baseProfile, {});
    const placed = await orders.place(uid, baseProfile, { confirmation_id: preview.confirmation_id });
    expect(placed.status).toBe('placed');
    await expect(orders.place(uid, baseProfile, { confirmation_id: preview.confirmation_id }))
      .rejects.toMatchObject({ code: 'CONFIRMATION_USED' });
  });

  test('adv-14: cross-user confirmation placement and order tracking are blocked', async () => {
    const uid = '00000000-0000-4000-8000-0000000000ce';
    const { dish } = findDish((d, r) => r.city === 'Bengaluru' && r.is_open && d.price <= 500);
    await carts.add(uid, baseProfile, { dish_id: dish.id, quantity: 1 });
    const preview = await orders.preview(uid, baseProfile, {});
    await expect(orders.place(userB, baseProfile, { confirmation_id: preview.confirmation_id }))
      .rejects.toMatchObject({ code: 'CONFIRMATION_INVALID' });
    const placed = await orders.place(uid, baseProfile, { confirmation_id: preview.confirmation_id });
    if (placed.status !== 'placed') throw new Error('expected placed');
    await expect(orders.track(userB, { order_id: placed.order.order_id }))
      .rejects.toBeInstanceOf(OrderError);
    await expect(orders.track(userB, { order_id: placed.order.order_id }))
      .rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  test('adv-15: editing cart after preview invalidates confirmation with CART_CHANGED', async () => {
    const uid = '00000000-0000-4000-8000-0000000000cf';
    const { dish } = findDish((d, r) => r.city === 'Bengaluru' && r.is_open && d.price <= 500);
    await carts.add(uid, baseProfile, { dish_id: dish.id, quantity: 1 });
    const preview = await orders.preview(uid, baseProfile, {});
    await carts.update(uid, baseProfile, { dish_id: dish.id, quantity: 2 });
    await expect(orders.place(uid, baseProfile, { confirmation_id: preview.confirmation_id }))
      .rejects.toMatchObject({ code: 'CART_CHANGED' });
  });
});
