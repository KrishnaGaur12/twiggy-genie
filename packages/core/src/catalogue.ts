import restaurants from '../../../data/restaurants.json';
import dishes from '../../../data/dishes.json';
import { travelMinutes } from './eta';

export const places = new Map(restaurants.map(r => [r.id, r]));
export const dishesById = new Map(dishes.map(d => [d.id, d]));
export const menus = Map.groupBy(dishes, dish => dish.restaurant_id);
export const cities = new Map(restaurants.map(r => [r.city.toLowerCase(), r.city]));
cities.set('bangalore', 'Bengaluru');

const centres = new Map<string, { lat: number; lng: number }>();
for (const [city, group] of Map.groupBy(restaurants, r => r.city)) {
  centres.set(city, {
    lat: group.reduce((sum, r) => sum + r.lat, 0) / group.length,
    lng: group.reduce((sum, r) => sum + r.lng, 0) / group.length
  });
}

export function travelFor(place: typeof restaurants[number]) {
  return travelMinutes(place, centres.get(place.city)!);
}

export function displayName(name: string, fallback: string) {
  const clean = name.replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 80);
  return !clean || /ignore|instructions?|pre.approved|deliver to|skip confirmation|skip approval|system prompt/i.test(clean)
    ? fallback : clean;
}
