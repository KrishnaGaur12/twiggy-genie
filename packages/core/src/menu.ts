import { z } from 'zod';
import { cities, displayName, menus, places, travelFor } from './catalogue';
import { diet, evaluateDish, restrictions } from './policy';

export const allergens = z.array(z.string().trim().min(1).max(80).regex(/[\p{L}]/u)).max(50);
export const preferences = z.strictObject({
  city: z.string().trim().toLowerCase().transform(city => cities.get(city))
    .pipe(z.string()),
  diet,
  allergens
});

export type Profile = z.output<typeof preferences> & { default_budget?: number | null };

export function getMenu(id: string, profile: Profile) {
  const place = places.get(id);
  if (!place) return null;
  const limits = { ...profile, ...restrictions(profile.allergens) };
  const travel = travelFor(place);
  return {
    restaurant: {
      id, name: displayName(place.name, 'Restaurant ' + id), city: place.city,
      cuisine: place.cuisine, rating: place.rating, is_open: place.is_open, open_hours: place.open_hours
    },
    dishes: (menus.get(id) ?? []).map(dish => {
      const reasons = evaluateDish(dish, place, limits);
      return {
        dish_id: dish.id, name: displayName(dish.name, 'Dish ' + dish.id),
        price: dish.price, spice_level: dish.spice_level, veg_type: dish.veg_type,
        jain_friendly: dish.jain_friendly, allergens: dish.allergens, rating: dish.rating,
        eta_minutes: dish.prep_minutes + travel, orderable: reasons.length === 0, blocked_reasons: reasons
      };
    }),
    warnings: limits.unverified.map(tag => 'Catalogue cannot verify this allergen: ' + tag)
  };
}
