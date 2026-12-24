import { z } from 'zod';
import restaurants from '../../../data/restaurants.json';
import { cities, menus, travelFor, displayName } from './catalogue';
import { diet, evaluateDish, restrictions } from './policy';

const label = z.string().trim().min(1).max(80);
const spice = z.int().min(0).max(5);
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

export function searchMenu(input: z.output<typeof searchInput>) {
  const { matches, warnings } = matchingDishes(input);
  return {
    count: matches.length, matches: matches.slice(0, input.limit), warnings,
    no_match_reason: matches.length ? null : 'No open menu matches all selected filters.'
  };
}

export function matchingDishes(input: z.output<typeof searchInput>, includeClosed = false) {
  const city = cities.get(input.city)!;
  const profile = { city, diet: input.diet, ...restrictions(input.allergens) };
  const terms = input.query?.toLowerCase().split(/\s+/) ?? [];
  const matches = [];
  for (const restaurant of restaurants) {
    if (restaurant.city !== city || (!includeClosed && !restaurant.is_open) || restaurant.rating < input.min_rating) continue;
    if (input.cuisine && restaurant.cuisine.toLowerCase() !== input.cuisine.toLowerCase()) continue;
    const travel = travelFor(restaurant);
    const restaurantName = displayName(restaurant.name, 'Restaurant ' + restaurant.id);
    const venue = [restaurantName, restaurant.cuisine].join(' ').toLowerCase();
    const venueMatch = terms.every(term => venue.includes(term));
    for (const dish of menus.get(restaurant.id) ?? []) {
      const reasons = evaluateDish(dish, restaurant, profile);
      if (reasons.some(reason => !(includeClosed && reason === 'RESTAURANT_CLOSED'))) continue;
      const total = dish.price * input.quantity;
      const eta = dish.prep_minutes + travel;
      if (total > (input.max_total ?? Infinity) || eta > (input.max_eta_minutes ?? Infinity)) continue;
      if (dish.spice_level < input.min_spice || dish.spice_level > input.max_spice) continue;
      const name = displayName(dish.name, 'Dish ' + dish.id);
      const dishName = name.toLowerCase();
      if (!venueMatch && !terms.every(term => dishName.includes(term))) continue;
      matches.push({
        dish_id: dish.id, name, veg_type: dish.veg_type, jain_friendly: dish.jain_friendly,
        allergens: dish.allergens, spice_level: dish.spice_level, unit_price: dish.price,
        quantity: input.quantity, total, eta_minutes: eta, rating: dish.rating,
        restaurant: { id: restaurant.id, name: restaurantName, city,
          cuisine: restaurant.cuisine, rating: restaurant.rating, is_open: restaurant.is_open }
      });
    }
  }
  matches.sort((a, b) => b.rating - a.rating || a.eta_minutes - b.eta_minutes ||
    a.total - b.total || a.dish_id.localeCompare(b.dish_id));
  return {
    matches,
    warnings: profile.unverified.map(name => 'Catalogue cannot verify this allergen: ' + name)
  };
}
