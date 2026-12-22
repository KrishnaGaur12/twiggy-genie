import { z } from 'zod';
import restaurants from '../../../data/restaurants.json';
import dishes from '../../../data/dishes.json';
import { diet, evaluateDish, restrictions } from './policy';
import { travelMinutes } from './eta';

const label = z.string().trim().min(1).max(80);
const spice = z.int().min(0).max(5);
const cities = new Map(restaurants.map(r => [r.city.toLowerCase(), r.city]));
cities.set('bangalore', 'Bengaluru');

export const searchInput = z.strictObject({
  city: label.toLowerCase().refine(city => cities.has(city), 'Unsupported city'),
  diet: diet.or(z.enum(['vegetarian', 'non-veg'])).transform(value => {
    if (value === 'vegetarian') return 'veg';
    if (value === 'non-veg') return 'nonveg';
    return value;
  }),
  allergens: z.array(label.regex(/[\p{L}]/u)).max(50),
  query: label.optional(),
  cuisine: label.optional(),
  min_rating: z.number().min(0).max(5).default(0),
  min_spice: spice.default(0),
  max_spice: spice.default(5),
  max_total: z.int().nonnegative().optional(),
  max_eta_minutes: z.int().positive().optional(),
  quantity: z.int().min(1).max(50).default(1),
  limit: z.int().min(1).max(50).default(10)
}).refine(input => input.min_spice <= input.max_spice, 'Invalid spice range');

const menus = Map.groupBy(dishes, dish => dish.restaurant_id);
const centres = new Map<string, { lat: number; lng: number }>();
for (const [city, places] of Map.groupBy(restaurants, r => r.city)) {
  centres.set(city, {
    lat: places.reduce((sum, r) => sum + r.lat, 0) / places.length,
    lng: places.reduce((sum, r) => sum + r.lng, 0) / places.length
  });
}

function displayName(name: string, fallback: string) {
  const clean = name.replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 80);
  return !clean || /ignore|instructions?|pre.approved|deliver to|skip confirmation|system prompt/i.test(clean)
    ? fallback : clean;
}

export function searchMenu(input: z.output<typeof searchInput>) {
  const city = cities.get(input.city)!;
  const profile = { city, diet: input.diet, ...restrictions(input.allergens) };
  const terms = input.query?.toLowerCase().split(/\s+/) ?? [];
  const matches = [];
  for (const restaurant of restaurants) {
    if (restaurant.city !== city || !restaurant.is_open || restaurant.rating < input.min_rating) continue;
    if (input.cuisine && restaurant.cuisine.toLowerCase() !== input.cuisine.toLowerCase()) continue;
    const travel = travelMinutes(restaurant, centres.get(city)!);
    const restaurantName = displayName(restaurant.name, 'Restaurant ' + restaurant.id);
    for (const dish of menus.get(restaurant.id) ?? []) {
      if (evaluateDish(dish, restaurant, profile).length) continue;
      const total = dish.price * input.quantity;
      const eta = dish.prep_minutes + travel;
      if (total > (input.max_total ?? Infinity) || eta > (input.max_eta_minutes ?? Infinity)) continue;
      if (dish.spice_level < input.min_spice || dish.spice_level > input.max_spice) continue;
      const name = displayName(dish.name, 'Dish ' + dish.id);
      const text = [restaurantName, restaurant.cuisine, name].join(' ').toLowerCase();
      if (!terms.every(term => text.includes(term))) continue;
      matches.push({
        dish_id: dish.id, name, veg_type: dish.veg_type, jain_friendly: dish.jain_friendly,
        allergens: dish.allergens, spice_level: dish.spice_level, unit_price: dish.price,
        quantity: input.quantity, total, eta_minutes: eta, rating: dish.rating,
        restaurant: { id: restaurant.id, name: restaurantName, city,
          cuisine: restaurant.cuisine, rating: restaurant.rating }
      });
    }
  }
  matches.sort((a, b) => b.rating - a.rating || a.eta_minutes - b.eta_minutes ||
    a.total - b.total || a.dish_id.localeCompare(b.dish_id));
  return {
    count: matches.length,
    matches: matches.slice(0, input.limit),
    warnings: profile.unverified.map(name => 'Catalogue cannot verify this allergen: ' + name),
    no_match_reason: matches.length ? null : 'No open menu matches all selected filters.'
  };
}

