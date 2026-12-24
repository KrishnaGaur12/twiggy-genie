import { createHash, randomBytes } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { CartError, describeCart, loadActiveCart, type Query, type Transaction } from './cart';
import type { Profile } from './menu';
import { eventsAt, simulationSpeed, type Status } from './simulator';

type DeliveryProfile = Profile & { address_line: string };
type Stage = 1 | 2;
type Confirmation = {
  id: string; cart_id: string; cart_version: number; stage: Stage;
  snapshot: Snapshot; expires_at: Date; consumed_at: Date | null;
};
type OrderRow = {
  id: string; restaurant_id: string; address: Snapshot['address']; total: number;
  eta_minutes: number; placed_at: Date; cancelled_at: Date | null; sim_speed: number; status: Status;
};

export const previewInput = z.strictObject({ max_total: z.int32().nonnegative().optional() });
export const placeInput = z.strictObject({ confirmation_id: z.string().regex(/^[\w-]{43}$/) });
export const trackInput = z.strictObject({ order_id: z.uuid().optional() });
export const cancelInput = z.strictObject({ order_id: z.uuid() });
const hash = (token: string) => createHash('sha256').update(token).digest('hex');

export class OrderError extends Error {
  constructor(public readonly code: string, public readonly order_id?: string) { super(code); }
}

async function databaseTime(query: Query) {
  // PostgreSQL now() is fixed at BEGIN, which may be before a long lock wait.
  const [row] = await query('SELECT clock_timestamp() AS instant', []) as { instant: Date }[];
  return row.instant;
}

function snapshot(cart: Awaited<ReturnType<typeof loadActiveCart>>, profile: DeliveryProfile, cap?: number) {
  if (!cart.lines.size) throw new CartError('CART_EMPTY');
  if (!profile.address_line?.trim()) throw new OrderError('VALIDATION');
  if (cap !== undefined) cart.max_total = Math.min(cart.max_total ?? Infinity, cap);
  const details = describeCart(cart, profile);
  return { ...details, address: { city: profile.city, address_line: profile.address_line.trim() } };
}
type Snapshot = ReturnType<typeof snapshot>;

async function issue(query: Query, userId: string, data: Snapshot, stage: Stage, now: Date) {
  const token = randomBytes(32).toString('base64url');
  const expires = new Date(now.getTime() + 600000);
  await query(
    `INSERT INTO confirmations(token_hash,user_id,cart_id,cart_version,stage,snapshot,total,expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [hash(token), userId, data.cart_id, data.version, stage, JSON.stringify(data), data.total, expires]
  );
  return { ...data, confirmation_id: token, expires_at: expires.toISOString(), stage };
}

async function advanceOrder(query: Query, userId: string, orderId?: string, cancel = false) {
  const [order] = await query(
    `SELECT id, restaurant_id, address, total, eta_minutes, placed_at, cancelled_at, sim_speed, status
     FROM orders WHERE user_id=$1 AND ($2::uuid IS NULL OR id=$2)
     ORDER BY placed_at DESC, id DESC LIMIT 1 FOR UPDATE`, [userId, orderId ?? null]
  ) as OrderRow[];
  if (!order) throw new OrderError('NOT_FOUND');
  const now = await databaseTime(query);
  const events = eventsAt(order.placed_at.getTime(), order.cancelled_at?.getTime() ?? null, now.getTime(), order.sim_speed);
  const current = events.at(-1)!.status;
  if (cancel) {
    if (current !== 'PLACED' && current !== 'ACCEPTED') throw new OrderError('NOT_CANCELLABLE');
    order.cancelled_at = now;
    events.push({ status: 'CANCELLED', at: now });
  }
  const status = events.at(-1)!.status;
  if (status !== order.status) {
    await query('UPDATE orders SET status=$3, cancelled_at=$4 WHERE user_id=$1 AND id=$2',
      [userId, order.id, status, order.cancelled_at]);
  }
  await query(
    `INSERT INTO order_events(order_id,status,at)
     SELECT id,e.status,e.at FROM orders, jsonb_to_recordset($3::jsonb) e(status text, at timestamptz)
     WHERE user_id=$1 AND id=$2 ON CONFLICT DO NOTHING`,
    [userId, order.id, JSON.stringify(events)]
  );
  const items = await query(
    `SELECT dish_id, name, quantity, unit_price, spice_level, unit_price * quantity AS subtotal
     FROM order_items JOIN orders ON orders.id=order_id WHERE user_id=$1 AND order_id=$2 ORDER BY dish_id`,
    [userId, order.id]
  ) as Snapshot['items'];
  return {
    order_id: order.id, restaurant_id: order.restaurant_id, total: order.total,
    address: order.address, items, status, eta_minutes: order.eta_minutes,
    placed_at: order.placed_at.toISOString(), cancelled_at: order.cancelled_at?.toISOString() ?? null,
    events: events.map(event => ({ status: event.status, at: event.at.toISOString() }))
  };
}

export function orderService(transaction: Transaction, speed = simulationSpeed()) {
  simulationSpeed(String(speed));
  return {
    async preview(userId: string, profile: DeliveryProfile, input: unknown = {}) {
      const args = previewInput.safeParse(input);
      if (!args.success || !userId.trim()) throw new OrderError('VALIDATION');
      return transaction(async query => {
        const cart = await loadActiveCart(query, userId, 'CART_EMPTY');
        const data = snapshot(cart, profile, args.data.max_total);
        return issue(query, userId, data, 1, await databaseTime(query));
      });
    },

    async place(userId: string, profile: DeliveryProfile, input: unknown) {
      const args = placeInput.safeParse(input);
      if (!args.success || !userId.trim()) throw new OrderError('CONFIRMATION_INVALID');
      return transaction(async query => {
        const [confirmation] = await query(
          `SELECT c.id, c.cart_id, c.cart_version, c.stage, c.snapshot, c.expires_at, c.consumed_at
           FROM confirmations c WHERE c.user_id=$1 AND c.token_hash=$2 FOR UPDATE`,
          [userId, hash(args.data.confirmation_id)]
        ) as Confirmation[];
        if (!confirmation) throw new OrderError('CONFIRMATION_INVALID');
        if (confirmation.consumed_at) {
          // A blocked SELECT may have taken its snapshot before the winner committed.
          const [existing] = await query(
            'SELECT id FROM orders WHERE user_id=$1 AND cart_id=$2', [userId, confirmation.cart_id]
          ) as { id: string }[];
          throw new OrderError('CONFIRMATION_USED', existing?.id);
        }
        const cart = await loadActiveCart(query, userId);
        const now = await databaseTime(query);
        if (confirmation.expires_at <= now) throw new OrderError('CONFIRMATION_EXPIRED');
        if (confirmation.cart_id !== cart.id || confirmation.cart_version !== cart.version) {
          throw new OrderError('CART_CHANGED');
        }
        const data = snapshot(cart, profile, confirmation.snapshot.constraints.max_total ?? undefined);
        if (!isDeepStrictEqual(confirmation.snapshot, data)) throw new OrderError('CART_CHANGED');

        const stepUp = confirmation.stage === 1 && data.requires_second_confirmation;
        await query('UPDATE confirmations SET consumed_at=$3, outcome=$4 WHERE user_id=$1 AND id=$2',
          [userId, confirmation.id, now, stepUp ? 'second_confirmation_required' : 'placed']);
        if (stepUp) {
          return { status: 'second_confirmation_required' as const, ...await issue(query, userId, data, 2, now) };
        }
        const [created] = await query(
          `INSERT INTO orders(user_id,restaurant_id,confirmation_id,cart_id,address,total,eta_minutes,placed_at,sim_speed,status)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'PLACED') RETURNING id`,
          [userId, data.restaurant_id, confirmation.id, data.cart_id, JSON.stringify(data.address),
            data.total, data.eta_minutes, now, speed]
        ) as { id: string }[];
        await query(
          `INSERT INTO order_items(order_id,dish_id,name,quantity,unit_price,spice_level)
           SELECT $1, dish_id, name, quantity, unit_price, spice_level FROM jsonb_to_recordset($2::jsonb)
           AS line(dish_id text, name text, quantity int, unit_price int, spice_level int)`,
          [created.id, JSON.stringify(data.items)]
        );
        await query("UPDATE carts SET status='ordered', version=version+1 WHERE user_id=$1 AND id=$2", [userId, data.cart_id]);
        return { status: 'placed' as const, order: await advanceOrder(query, userId, created.id) };
      });
    },

    async track(userId: string, input: unknown = {}) {
      const args = trackInput.safeParse(input);
      if (!userId.trim() || !args.success) throw new OrderError('VALIDATION');
      return transaction(query => advanceOrder(query, userId, args.data.order_id));
    },

    async cancel(userId: string, input: unknown) {
      const args = cancelInput.safeParse(input);
      if (!userId.trim() || !args.success) throw new OrderError('VALIDATION');
      return transaction(query => advanceOrder(query, userId, args.data.order_id, true));
    }
  };
}
