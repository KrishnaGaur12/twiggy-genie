import { expect, test } from 'vitest';
import intents from '../data/intents.json';
import restaurants from '../data/restaurants.json';
import dishes from '../data/dishes.json';
import { searchMenu, searchInput } from '../packages/core/src/search';
import { travelFor } from '../packages/core/src/catalogue';

test('measure the catalogue assumptions behind the sample intents', () => {
  const matches = (id: number, filters: Record<string, unknown>) => {
    const { diet, allergens, city } = intents.find(i => i.id === id)!.profile;
    return searchMenu(searchInput.parse({ diet, allergens, city, ...filters })).count;
  };
  const checks = [
    { ids: [5], query: 'biryani' },
    { ids: [6], query: 'Spice House 7' },
    { ids: [15, 29], query: 'chicken biryani' },
    { ids: [20, 34], cuisine: 'Desserts' },
    { ids: [10, 17, 24, 31, 38], cuisine: 'Chinese' },
    { ids: [3], query: 'prawn curry' },
    { ids: [12, 19, 26, 33, 40], query: 'egg fried rice' }
  ];
  for (const { ids, ...filters } of checks) {
    for (const id of ids) expect(matches(id, filters), 'intent ' + id).toBe(0);
  }
  const spicy = matches(1, { min_spice: 4, max_total: 299, max_eta_minutes: 30 });
  const travel = new Map(restaurants.map(r => [r.id, travelFor(r)]));
  const eta = dishes.map(d => d.prep_minutes + travel.get(d.restaurant_id)!).sort((a, b) => a - b);
  console.log('ETA min / median / max:', eta[0], eta[eta.length / 2], eta.at(-1));
  console.log('Intent 1 matches:', spicy, 'No exact match:', checks.flatMap(c => c.ids).length);
  expect(spicy).toBe(4);
});
