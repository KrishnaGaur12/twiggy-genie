import { z } from 'zod';

export const diet = z.enum(['veg', 'jain', 'eggetarian', 'nonveg']);
const aliases: Record<string, string[]> = {
  dairy: ['milk', 'lactose', 'paneer', 'doodh', 'malai', 'ghee', 'milk products', 'dairy products'],
  peanut: ['peanuts', 'groundnut', 'groundnuts', 'moongphali', 'mungfali', 'moongfali'],
  tree_nut: ['tree nuts', 'cashew', 'cashews', 'kaju', 'almond', 'almonds', 'badam', 'walnut', 'walnuts'],
  gluten: ['wheat', 'gehu', 'maida', 'atta'],
  shellfish: ['prawn', 'prawns', 'jhinga', 'shrimp', 'crab', 'crabs'],
  soy: ['soya', 'soybean', 'soybeans'],
  egg: ['eggs', 'anda', 'ande']
};

const normalize = (word: string) => word.trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
const lookup = new Map<string, string[]>();
for (const [key, names] of Object.entries(aliases)) {
  for (const name of [key, ...names]) lookup.set(normalize(name), [key]);
}
for (const name of ['nut', 'nuts']) lookup.set(name, ['tree_nut', 'peanut']);

export function restrictions(values: string[]) {
  const excluded = new Set<string>();
  const unverified = new Set<string>();
  for (const value of values) {
    const name = normalize(value);
    const tags = lookup.get(name);
    if (tags) tags.forEach(tag => excluded.add(tag));
    else unverified.add(name);
  }
  return { excluded, unverified: [...unverified] };
}

type Dish = { name: string; veg_type: string; jain_friendly: boolean; allergens: string[] };
type Restaurant = { city: string; is_open: boolean };
type Profile = { city: string; diet: z.infer<typeof diet> } & ReturnType<typeof restrictions>;

export function evaluateDish(dish: Dish, restaurant: Restaurant, profile: Profile) {
  const reasons: string[] = [];
  if (profile.city !== restaurant.city) reasons.push('OUT_OF_DELIVERY_AREA');
  if (!restaurant.is_open) reasons.push('RESTAURANT_CLOSED');
  const allowed = {
    veg: dish.veg_type === 'veg',
    jain: dish.veg_type === 'veg' && dish.jain_friendly,
    eggetarian: ['veg', 'egg'].includes(dish.veg_type),
    nonveg: ['veg', 'egg', 'nonveg'].includes(dish.veg_type)
  };
  if (!allowed[profile.diet]) reasons.push('DIET_BLOCKED');
  if (dish.allergens.some(tag => profile.excluded.has(tag)) ||
      profile.unverified.some(word => normalize(dish.name).includes(word))) {
    reasons.push('ALLERGEN_BLOCKED');
  }
  return reasons;
}
