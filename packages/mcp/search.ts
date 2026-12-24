import { z } from 'zod';
import { allergens, type Profile } from '../core/src/menu';
import { matchingDishes, searchInput } from '../core/src/search';

const filters = searchInput.shape;
export const restaurantInput = z.strictObject({
  query: filters.query, cuisine: filters.cuisine, veg_only: z.boolean().default(false),
  min_rating: filters.min_rating, min_spice: filters.min_spice, max_spice: filters.max_spice,
  max_price: z.int().nonnegative().optional(), max_eta_minutes: filters.max_eta_minutes,
  exclude_allergens: allergens.default([]), include_closed: z.boolean().default(false),
  sort: z.enum(['rating', 'price', 'eta', 'price_asc', 'rating_desc', 'eta_asc']).default('rating'),
  limit: z.int().min(1).max(20).default(5)
}).refine(q => q.min_spice <= q.max_spice, 'Invalid spice range');

type Filters = z.output<typeof restaurantInput>;

export function searchRestaurants(profile: Profile, args: Filters) {
  function select(filters: Filters) {
    const input = {
      city: profile.city.toLowerCase(), diet: profile.diet,
      allergens: [...profile.allergens, ...filters.exclude_allergens],
      query: filters.query, cuisine: filters.cuisine, min_rating: filters.min_rating,
      min_spice: filters.min_spice, max_spice: filters.max_spice,
      max_total: filters.max_price, max_eta_minutes: filters.max_eta_minutes, quantity: 1, limit: 50
    };
    const { matches, warnings } = matchingDishes(input, filters.include_closed);
    const safe = matches.filter(d => !filters.veg_only || d.veg_type === 'veg');
    const compare = (a: typeof safe[number], b: typeof safe[number]) => {
      if (filters.sort.startsWith('price')) return a.unit_price - b.unit_price;
      if (filters.sort.startsWith('eta')) return a.eta_minutes - b.eta_minutes;
      return b.restaurant.rating - a.restaurant.rating || b.rating - a.rating;
    };
    safe.sort((a,b) => Number(b.restaurant.is_open) - Number(a.restaurant.is_open) || compare(a,b));
    return { groups: Map.groupBy(safe, d => d.restaurant.id), warnings };
  }

  const { groups, warnings } = select(args);
  const restaurants = [...groups.values()].slice(0, args.limit).map(group => ({
    ...group[0].restaurant, eta_minutes: group[0].eta_minutes,
    matching_dishes: group.slice(0, 3).map(({ restaurant, ...dish }) => ({
      ...dish, price: dish.unit_price, orderable: restaurant.is_open
    }))
  }));
  const relaxations = [];
  if (!restaurants.length) {
    const defaults = { query: undefined, cuisine: undefined, min_rating: 0, min_spice: 0,
      max_spice: 5, max_price: undefined, max_eta_minutes: undefined };
    for (const key of Object.keys(defaults) as (keyof typeof defaults)[]) {
      if (args[key] === defaults[key]) continue;
      const other = select({ ...args, [key]: defaults[key] }).groups;
      if (other.size) {
        const prices = [...other.values()].flat().map(d => d.unit_price);
        relaxations.push({ dropped: key, matches: other.size, cheapest: Math.min(...prices) });
      }
    }
  }
  return { restaurants, warnings, relaxations,
    no_match_reason: restaurants.length ? null : 'No restaurant meets all filters and dietary restrictions.' };
}
