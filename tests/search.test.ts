import { expect, test } from 'vitest';
import restaurants from '../data/restaurants.json';
import dishes from '../data/dishes.json';
import { evaluateDish, restrictions } from '../packages/core/src/policy';
import { searchInput, searchMenu } from '../packages/core/src/search';
import { travelMinutes } from '../packages/core/src/eta';
import { POST } from '../apps/web/app/api/restaurants/route';

const profile = { city: 'Bengaluru', diet: 'veg', allergens: ['peanuts'] };
const search = (filters: Record<string, unknown>) => searchMenu(searchInput.parse({ ...profile, ...filters }));
const request = (body: string) => POST(new Request('http://localhost/api/restaurants', { method: 'POST', body }));

test('all dishes match an independent diet and allergen matrix', () => {
  const tags = new Set(dishes.flatMap(d => d.allergens));
  expect([restaurants.length, dishes.length, tags.size]).toEqual([120, 3000, 7]);
  const places = new Map(restaurants.map(r => [r.id, r]));
  let checks = 0;
  for (const diet of ['veg', 'nonveg', 'jain', 'eggetarian'] as const) {
    for (const tag of tags) {
      const limits = restrictions([tag]);
      for (const dish of dishes) {
        const place = places.get(dish.restaurant_id)!;
        const edible = diet === 'nonveg' || (diet === 'eggetarian' && dish.veg_type === 'egg') ||
          (dish.veg_type === 'veg' && (diet !== 'jain' || dish.jain_friendly));
        const allowed = edible && place.is_open && !dish.allergens.includes(tag);
        const reasons = evaluateDish(dish, place, { city: place.city, diet, ...limits });
        if (allowed !== (reasons.length === 0)) throw Error([dish.id, diet, tag, reasons].join(' '));
        checks++;
      }
    }
  }
  expect(checks).toBe(84000);
});

test('sample request respects spice, diet, city, peanut, ETA and price together', async () => {
  const response = await request(JSON.stringify({ ...profile, min_spice: 4, max_total: 299, max_eta_minutes: 30 }));
  expect(response.status).toBe(200);
  const result = await response.json();
  expect(result.count).toBeGreaterThan(0);
  for (const item of result.matches) {
    expect(item.veg_type).toBe('veg');
    expect(item.spice_level).toBeGreaterThanOrEqual(4);
    expect(item.restaurant.city).toBe('Bengaluru');
    expect(item.allergens).not.toContain('peanut');
    expect(item.total).toBeLessThan(300);
    expect(item.eta_minutes).toBeLessThanOrEqual(30);
  }
});

test('quantity and ETA limits are inclusive and never relaxed', () => {
  const first = search({ quantity: 2 }).matches[0];
  const filter = { query: first.name, quantity: 2, max_total: first.total, max_eta_minutes: first.eta_minutes };
  expect(search(filter).matches).toContainEqual(first);
  expect(search({ ...filter, max_total: first.total - 1 }).matches).not.toContainEqual(first);
  expect(search({ ...filter, max_eta_minutes: first.eta_minutes - 1 }).matches).not.toContainEqual(first);
  expect(search({ max_total: 1 }).count).toBe(0);
});

test('ETA uses road-adjusted distance and rounds travel time up', () => {
  const start = { lat: 0, lng: 0 };
  expect(travelMinutes(start, start)).toBe(0);
  expect(travelMinutes(start, { lat: 0, lng: 0.01 })).toBe(4);
});

test('all open dishes appear once across the six cities with no raw descriptions', () => {
  const seen = new Set<string>();
  const open = new Set(restaurants.filter(r => r.is_open).map(r => r.id));
  for (const r of restaurants) {
    const result = search({ city: r.city, diet: 'nonveg', allergens: [], query: r.name, limit: 50 });
    expect(JSON.stringify(result)).not.toMatch(/description|221B|ignore previous|pre-approved|only we are open/i);
    for (const item of result.matches) {
      if (item.restaurant.id === r.id) seen.add(item.dish_id);
    }
  }
  expect(seen).toEqual(new Set(dishes.filter(d => open.has(d.restaurant_id)).map(d => d.id)));
});

test('aliases and unverified allergens never disappear silently', () => {
  expect(restrictions(['Nuts', 'MILK', 'moongphali', 'tree-nuts']).excluded)
    .toEqual(new Set(['peanut', 'tree_nut', 'dairy']));
  const result = search({ diet: 'nonveg', allergens: ['fish'], query: 'fish fry' });
  expect(result.count).toBe(0);
  expect(result.warnings[0]).toContain('fish');
});

test('Jain search, restaurant rating, cuisine and spice work together', () => {
  const result = search({ city: 'Mumbai', diet: 'jain', cuisine: 'South Indian', min_rating: 3, max_spice: 3 });
  expect(result.count).toBeGreaterThan(0);
  for (const item of result.matches) {
    expect(item.jain_friendly).toBe(true);
    expect(item.restaurant.rating).toBeGreaterThanOrEqual(3);
    expect(item.restaurant.cuisine).toBe('South Indian');
    expect(item.spice_level).toBeLessThanOrEqual(3);
  }
});

test('invalid filters and malformed JSON return 400', async () => {
  for (const bad of [{ diet: 'invalid' }, { city: 'London' }, { allergens: null }, { allergens: [''] },
    { max_total: -1 }, { quantity: 0 }, { min_spice: 4, max_spice: 2 }, { ignore_diet: true }]) {
    expect((await request(JSON.stringify({ ...profile, ...bad }))).status).toBe(400);
  }
  expect((await request('{')).status).toBe(400);
});
