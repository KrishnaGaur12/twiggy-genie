import type { Pool } from 'pg';
import { places, displayName } from '../core/src/catalogue';

export async function history(pool: Pool, userId: string, restaurantQuery: string | undefined, limit: number) {
  const ids = [...places.values()].filter(r =>
    !restaurantQuery || displayName(r.name, r.id).toLowerCase().includes(restaurantQuery.toLowerCase())
  ).map(r => r.id);
  const { rows } = await pool.query(
    `SELECT o.id AS order_id, o.restaurant_id, o.total, o.placed_at, i.dish_id, i.name, i.quantity, i.unit_price
     FROM (SELECT * FROM orders WHERE user_id=$1 AND cancelled_at IS NULL AND restaurant_id=ANY($2::text[])
       ORDER BY placed_at DESC, id DESC LIMIT $3) o
     JOIN order_items i ON i.order_id=o.id ORDER BY o.placed_at DESC, o.id DESC, i.dish_id`, [userId, ids, limit]);
  const usual = new Map<string, { dish_id: string; name: string; quantity: number }>();
  const orders = [...Map.groupBy(rows, row => row.order_id).values()].map(lines => {
    const first = lines[0];
    const items = lines.map(line => {
      const item = { dish_id: line.dish_id as string, name: line.name as string, quantity: line.quantity as number };
      const previous = usual.get(item.dish_id);
      usual.set(item.dish_id, { ...item, quantity: (previous?.quantity ?? 0) + item.quantity });
      return { ...item, unit_price: line.unit_price };
    });
    return { order_id: first.order_id, restaurant_id: first.restaurant_id,
      restaurant_name: displayName(places.get(first.restaurant_id)!.name, first.restaurant_id),
      placed_at: first.placed_at.toISOString(), total: first.total, items };
  });
  return { orders, most_ordered_dishes: [...usual.values()].sort((a,b) => b.quantity - a.quantity).slice(0,5) };
}
