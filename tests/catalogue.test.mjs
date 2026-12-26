import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = name => JSON.parse(readFileSync(new URL('../data/' + name + '.json', import.meta.url)));
test('catalogue IDs are unique, complete and consistent across files', () => {
  const restaurants = read('restaurants');
  const dishes = read('dishes');
  assert.equal(restaurants.length, 120);
  assert.equal(new Set(restaurants.map(r => r.id)).size, 120);
  assert.equal(new Set(restaurants.map(r => r.city)).size, 6);
  assert.equal(dishes.length, 3000);
  assert.equal(new Set(dishes.map(d => d.id)).size, 3000);
  for (const r of restaurants) assert.equal(dishes.filter(d => d.restaurant_id === r.id).length, 25);
  for (const d of dishes) {
    assert.ok(Number.isInteger(d.price) && d.price > 0);
    assert.ok(Number.isInteger(d.spice_level) && d.spice_level >= 0 && d.spice_level <= 5);
    assert.ok(['veg', 'egg', 'nonveg'].includes(d.veg_type));
    assert.ok(Array.isArray(d.allergens));
  }
  assert.equal(read('intents').length, 40);
});
