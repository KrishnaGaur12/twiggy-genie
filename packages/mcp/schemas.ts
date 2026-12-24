import { z } from 'zod';

const strings = z.array(z.string());
const restaurant = z.object({
  id: z.string(), name: z.string(), cuisine: z.string(), rating: z.number(), is_open: z.boolean()
});
const dish = z.object({
  dish_id: z.string(), name: z.string(), price: z.int(), eta_minutes: z.int(), rating: z.number(),
  spice_level: z.int(), veg_type: z.string(), jain_friendly: z.boolean(), allergens: strings,
  orderable: z.boolean()
});
export const searchResult = z.object({
  restaurants: z.array(restaurant.extend({ city: z.string(), eta_minutes: z.int(),
    matching_dishes: z.array(dish.extend({ unit_price: z.int(), total: z.int(), quantity: z.int() })).max(3) })),
  relaxations: z.array(z.object({ dropped: z.string(), matches: z.int(), cheapest: z.int() })),
  warnings: strings, no_match_reason: z.string().nullable()
});
export const menuResult = z.object({
  restaurant: restaurant.extend({ city: z.string(), open_hours: z.string() }),
  dishes: z.array(dish.extend({ blocked_reasons: strings })), warnings: strings
});

const item = z.object({
  dish_id: z.string(), name: z.string(), quantity: z.int(), unit_price: z.int(),
  subtotal: z.int(), spice_level: z.int()
});
const address = z.object({ city: z.string(), address_line: z.string() });
const cart = z.object({
  cart_id: z.uuid(), version: z.int(), restaurant_id: z.string().nullable(),
  items: z.array(item), total: z.int(), eta_minutes: z.int().nullable(),
  default_budget: z.int().nullable(), over_budget: z.boolean(), requires_second_confirmation: z.boolean(),
  warnings: strings, constraints: z.object({
    max_total: z.int().nullable(), max_eta_minutes: z.int().nullable(), exclude_allergens: strings
  })
});
export const cartResult = cart.extend({ cart });
export const previewResult = cart.extend({
  confirmation_id: z.string(), expires_at: z.string(), stage: z.int(), address
});
const state = z.enum(['PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED','CANCELLED']);
export const orderResult = z.object({
  order_id: z.uuid(), restaurant_id: z.string(), address, total: z.int(), eta_minutes: z.int(),
  items: z.array(item), status: state, placed_at: z.string(), cancelled_at: z.string().nullable(),
  events: z.array(z.object({ status: state, at: z.string() }))
});
export const placeResult = z.object({
  status: z.enum(['placed','second_confirmation_required']),
  order: orderResult.optional(), ...previewResult.partial().shape
}).refine(result => result.status === 'placed'
  ? orderResult.safeParse(result.order).success : previewResult.safeParse(result).success);

const historyItem = item.pick({ dish_id: true, name: true, quantity: true });
export const historyResult = z.object({
  orders: z.array(z.object({ order_id: z.uuid(), restaurant_id: z.string(), restaurant_name: z.string(),
    placed_at: z.string(), total: z.int(), items: z.array(historyItem.extend({ unit_price: z.int() })) })),
  most_ordered_dishes: z.array(historyItem)
});
