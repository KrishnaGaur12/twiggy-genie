import { z } from 'zod';
import { dishesById, places, travelFor, displayName } from './catalogue';
import { allergens, type Profile } from './menu';
import { evaluateDish, restrictions } from './policy';

const dishId = z.string().trim().min(1).max(80);
export const addInput = z.strictObject({
  dish_id: dishId,
  quantity: z.int().min(1).max(50).default(1),
  replace_cart: z.boolean().default(false),
  exclude_allergens: allergens.default([]),
  max_total: z.int32().nonnegative().optional(),
  max_eta_minutes: z.int32().positive().optional()
});
export const editInput = z.strictObject({
  dish_id: dishId,
  quantity: z.int().min(0).max(50),
  replace_with_dish_id: dishId.optional()
}).refine(edit => edit.quantity > 0 || !edit.replace_with_dish_id);

export type Query = (sql: string, params: unknown[]) => Promise<unknown[]>;
export type Transaction = <T>(work: (query: Query) => Promise<T>) => Promise<T>;
type Cart = {
  id: string;
  version: number;
  extra_allergens: string[];
  max_total: number | null;
  max_eta_minutes: number | null;
  lines: Map<string, number>;
};

export class CartError extends Error {
  constructor(public readonly code: string) { super(code); }
}

function findDish(id: string) {
  const dish = dishesById.get(id);
  if (!dish) throw new CartError('NOT_FOUND');
  return dish;
}

function insert(cart: Cart, id: string, quantity: number) {
  const dish = findDish(id);
  for (const other of cart.lines.keys()) {
    if (findDish(other).restaurant_id !== dish.restaurant_id) throw new CartError('CART_RESTAURANT_CONFLICT');
  }
  const next = (cart.lines.get(id) ?? 0) + quantity;
  if (next > 50) throw new CartError('VALIDATION');
  cart.lines.set(id, next);
}

export function describeCart(cart: Cart, profile: Profile) {
  const limits = restrictions([...profile.allergens, ...cart.extra_allergens]);
  const policy = { city: profile.city, diet: profile.diet, ...limits };
  let total = 0;
  let eta = 0;
  let restaurantId: string | null = null;
  const items = [];
  for (const [id, quantity] of cart.lines) {
    const dish = findDish(id);
    const place = places.get(dish.restaurant_id)!;
    const reasons = evaluateDish(dish, place, policy);
    if (reasons.length) throw new CartError(reasons[0]);
    restaurantId = place.id;
    const subtotal = dish.price * quantity;
    total += subtotal;
    eta = Math.max(eta, dish.prep_minutes + travelFor(place));
    items.push({ dish_id: id, name: displayName(dish.name, 'Dish ' + id), quantity,
      unit_price: dish.price, subtotal, spice_level: dish.spice_level });
  }
  if (total > (cart.max_total ?? Infinity) || eta > (cart.max_eta_minutes ?? Infinity)) {
    throw new CartError('LIMIT_EXCEEDED');
  }
  const over = total > (profile.default_budget ?? Infinity);
  const warnings = limits.unverified.map(tag => 'Catalogue cannot verify this allergen: ' + tag);
  if (over) warnings.push('OVER_DEFAULT_BUDGET');
  if (total > 2000) warnings.push('HIGH_VALUE');
  return {
    cart_id: cart.id, version: cart.version, restaurant_id: restaurantId, items, total,
    eta_minutes: items.length ? eta : null, default_budget: profile.default_budget ?? null,
    over_budget: over, requires_second_confirmation: over || total > 2000, warnings,
    constraints: { max_total: cart.max_total, max_eta_minutes: cart.max_eta_minutes,
      exclude_allergens: [...limits.excluded, ...limits.unverified] }
  };
}

export async function loadActiveCart(query: Query, userId: string, missing = 'CART_CHANGED'): Promise<Cart> {
  const [row] = await query(
    "SELECT id, version, extra_allergens, max_total, max_eta_minutes FROM carts WHERE user_id=$1 AND status='active' FOR UPDATE",
    [userId]
  ) as Omit<Cart, 'lines'>[];
  if (!row) throw new CartError(missing);
  const lines = await query(
    'SELECT dish_id, quantity FROM cart_items JOIN carts ON carts.id=cart_id WHERE user_id=$1 AND cart_id=$2 ORDER BY dish_id',
    [userId, row.id]
  ) as { dish_id: string; quantity: number }[];
  return { ...row, lines: new Map(lines.map(line => [line.dish_id, line.quantity])) };
}

// The caller supplies an authenticated identity and a server-loaded profile.
// Lock before reading lines so two writers cannot compute from the same version.
export function cartService(transaction: Transaction) {
  function run(userId: string, profile: Profile, change?: (cart: Cart) => void) {
    if (!userId.trim()) throw new CartError('VALIDATION');
    return transaction(async query => {
      await query("INSERT INTO carts(user_id) VALUES ($1) ON CONFLICT DO NOTHING", [userId]);
      const cart = await loadActiveCart(query, userId);
      if (!change) return describeCart(cart, profile);
      change(cart);
      cart.version++;
      if (!cart.lines.size) {
        cart.extra_allergens = [];
        cart.max_total = null;
        cart.max_eta_minutes = null;
      }
      const result = describeCart(cart, profile);
      await query(
        `UPDATE carts SET restaurant_id=$3, version=$4, extra_allergens=$5, max_total=$6, max_eta_minutes=$7
         WHERE user_id=$1 AND id=$2`,
        [userId, cart.id, result.restaurant_id, cart.version, cart.extra_allergens, cart.max_total, cart.max_eta_minutes]
      );
      await query('DELETE FROM cart_items USING carts WHERE carts.id=cart_id AND user_id=$1 AND cart_id=$2', [userId, cart.id]);
      if (cart.lines.size) {
        await query(
          `INSERT INTO cart_items(cart_id, dish_id, quantity)
           SELECT id, item.key, item.value::int FROM carts, jsonb_each_text($3::jsonb) AS item
           WHERE user_id=$1 AND id=$2`,
          [userId, cart.id, JSON.stringify(Object.fromEntries(cart.lines))]
        );
      }
      return result;
    });
  }

  return {
    async view(userId: string, profile: Profile) {
      return run(userId, profile);
    },
    async add(userId: string, profile: Profile, input: unknown) {
      const parsed = addInput.safeParse(input);
      if (!parsed.success) throw new CartError('VALIDATION');
      const args = parsed.data;
      return run(userId, profile, cart => {
        if (args.replace_cart) cart.lines.clear();
        const extra = restrictions([...cart.extra_allergens, ...args.exclude_allergens]);
        cart.extra_allergens = [...extra.excluded, ...extra.unverified];
        if (args.max_total !== undefined) {
          cart.max_total = Math.min(cart.max_total ?? Infinity, args.max_total);
        }
        if (args.max_eta_minutes) {
          cart.max_eta_minutes = Math.min(cart.max_eta_minutes ?? Infinity, args.max_eta_minutes);
        }
        insert(cart, args.dish_id, args.quantity);
      });
    },
    async update(userId: string, profile: Profile, input: unknown) {
      const parsed = editInput.safeParse(input);
      if (!parsed.success) throw new CartError('VALIDATION');
      const args = parsed.data;
      return run(userId, profile, cart => {
        if (!cart.lines.delete(args.dish_id)) throw new CartError('NOT_FOUND');
        if (args.quantity) insert(cart, args.replace_with_dish_id ?? args.dish_id, args.quantity);
      });
    }
  };
}
