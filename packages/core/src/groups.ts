import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { cartService, type Query, type Transaction } from './cart';
import { orderService } from './orders';
import { getMenu, type Profile } from './menu';
import { evaluateDish, restrictions } from './policy';
import { dishesById, places } from './catalogue';
type Member = Profile & {
    user_id: string;
    address_line: string;
};
type Group = {
    id: string;
    owner_id: string;
    restaurant_id: string;
    order_id: string | null;
    expires_at: Date;
};
type Line = {
    user_id: string;
    dish_id: string;
    quantity: number;
};
const digest = (token: string) => createHash('sha256').update(token).digest('hex');
export class GroupError extends Error {
    constructor(public code: string) { super(code); }
}
export const groupAction = z.discriminatedUnion('action', [
    z.strictObject({ action: z.literal('create'), restaurant_id: z.string().min(1).max(80) }),
    z.strictObject({ action: z.literal('join') }),
    z.strictObject({ action: z.literal('set_item'), dish_id: z.string().min(1).max(80), quantity: z.int().min(0).max(50) }),
    z.strictObject({ action: z.literal('preview') }),
    z.strictObject({ action: z.literal('confirm'), confirmation_id: z.string().regex(/^[\w-]{43}$/) })
]);
type Action = z.infer<typeof groupAction>;
export function groupService(transaction: Transaction) {
    async function profile(q: Query, id: string) {
        const [row] = await q('SELECT user_id,city,diet,allergens,address_line,default_budget FROM user_profiles WHERE user_id=$1 FOR SHARE', [id]) as Member[];
        if (!row)
            throw new GroupError('PROFILE_REQUIRED');
        return row;
    }
    async function members(q: Query, id: string) {
        return await q(`SELECT p.user_id,p.city,p.diet,p.allergens,p.address_line,p.default_budget FROM user_profiles p
      JOIN group_members m ON m.user_id=p.user_id WHERE m.group_id=$1 ORDER BY p.user_id FOR SHARE OF p`, [id]) as Member[];
    }
    function combined(owner: Member, people: Member[]) {
        if (people.some(p => p.city !== owner.city))
            throw new GroupError('OUT_OF_DELIVERY_AREA');
        const diet = people.some(p => p.diet === 'jain') ? 'jain' : people.some(p => p.diet === 'veg') ? 'veg' :
            people.some(p => p.diet === 'eggetarian') ? 'eggetarian' : 'nonveg';
        return { ...owner, diet, allergens: [...new Set(people.flatMap(p => p.allergens))] } as Member;
    }
    async function state(q: Query, g: Group, user: string) {
        const people = await members(q, g.id);
        const mine = people.find(p => p.user_id === user);
        const owner = people.find(p => p.user_id === g.owner_id);
        if (!mine || !owner)
            throw new GroupError('NOT_FOUND');
        const policy = combined(owner, people);
        const key = 'group:' + g.id;
        const nested: Transaction = async (work) => work(q);
        const carts = cartService(nested);
        const orders = orderService(nested);
        return { people, policy, key, carts, orders };
    }
    async function find(q: Query, token: string | null) {
        if (!token || !/^[\w-]{43}$/.test(token))
            throw new GroupError('NOT_FOUND');
        const [g] = await q('SELECT id,owner_id,restaurant_id,order_id,expires_at FROM group_orders WHERE invite_hash=$1 AND expires_at>clock_timestamp() FOR UPDATE', [digest(token)]) as Group[];
        if (!g)
            throw new GroupError('NOT_FOUND');
        return g;
    }
    async function view(q: Query, g: Group, user: string) {
        const s = await state(q, g, user);
        const cart = await s.carts.view(s.key, s.policy);
        const lines = await q('SELECT user_id,dish_id,quantity FROM group_lines WHERE group_id=$1', [g.id]) as Line[];
        const menu = getMenu(g.restaurant_id, s.policy);
        const order = g.order_id ? await s.orders.track(s.key, { order_id: g.order_id }) : null;
        const publicOrder = order ? { order_id: order.order_id, status: order.status, total: order.total, eta_minutes: order.eta_minutes, events: order.events } : null;
        return { group_id: g.id, is_owner: g.owner_id === user, member_count: s.people.length,
            restaurant: menu?.restaurant, dishes: menu?.dishes, warnings: menu?.warnings,
            cart, my_items: lines.filter(l => l.user_id === user).map(l => ({ dish_id: l.dish_id, quantity: l.quantity })),
            order: g.owner_id === user ? order : publicOrder };
    }
    return {
        async view(user: string, token: string | null) { return transaction(async (q) => view(q, await find(q, token), user)); },
        async act(user: string, token: string | null, input: unknown) {
            const parsed = groupAction.safeParse(input);
            if (!parsed.success)
                throw new GroupError('VALIDATION');
            const action: Action = parsed.data;
            return transaction(async (q) => {
                if (action.action === 'create') {
                    const owner = await profile(q, user);
                    const place = places.get(action.restaurant_id);
                    if (!place || place.city !== owner.city)
                        throw new GroupError('OUT_OF_DELIVERY_AREA');
                    if (!place.is_open)
                        throw new GroupError('RESTAURANT_CLOSED');
                    const invite = randomBytes(32).toString('base64url');
                    const [g] = await q('INSERT INTO group_orders(owner_id,invite_hash,restaurant_id) VALUES($1,$2,$3) RETURNING *', [user, digest(invite), place.id]) as Group[];
                    await q('INSERT INTO group_members(group_id,user_id) VALUES($1,$2)', [g.id, user]);
                    return { ...await view(q, g, user), invite };
                }
                const g = await find(q, token);
                if (action.action === 'join') {
                    // Existing members may reopen tracking after reload. New members cannot join after checkout.
                    if (g.order_id)
                        return view(q, g, user);
                    const guest = await profile(q, user);
                    const people = await members(q, g.id);
                    if (!people.some(p => p.user_id === user)) {
                        if (people.length >= 12)
                            throw new GroupError('GROUP_FULL');
                        const owner = people.find(p => p.user_id === g.owner_id)!;
                        const policy = combined(owner, [...people, guest]);
                        const lines = await q('SELECT user_id,dish_id,quantity FROM group_lines WHERE group_id=$1', [g.id]) as Line[];
                        for (const line of lines) {
                            const dish = dishesById.get(line.dish_id)!;
                            if (evaluateDish(dish, places.get(dish.restaurant_id)!, { ...policy, ...restrictions(policy.allergens) }).length)
                                throw new GroupError('GROUP_DIET_CONFLICT');
                        }
                        await q('INSERT INTO group_members(group_id,user_id) VALUES($1,$2)', [g.id, user]);
                        // Membership changes invalidate any owner's earlier preview.
                        await q("UPDATE carts SET version=version+1 WHERE user_id=$1 AND status='active'", ['group:' + g.id]);
                    }
                    return view(q, g, user);
                }
                const s = await state(q, g, user);
                if (g.order_id)
                    throw new GroupError('GROUP_CLOSED');
                if (action.action === 'set_item') {
                    const dish = dishesById.get(action.dish_id);
                    if (!dish || dish.restaurant_id !== g.restaurant_id)
                        throw new GroupError('CART_RESTAURANT_CONFLICT');
                    const [count] = await q('SELECT COALESCE(sum(quantity),0)::int AS quantity FROM group_lines WHERE group_id=$1 AND dish_id=$2 AND user_id<>$3', [g.id, dish.id, user]) as {
                        quantity: number;
                    }[];
                    const quantity = Number(count.quantity) + action.quantity;
                    if (quantity > 50)
                        throw new GroupError('VALIDATION');
                    const cart = await s.carts.view(s.key, s.policy);
                    const exists = cart.items.some(i => i.dish_id === dish.id);
                    if (exists)
                        await s.carts.update(s.key, s.policy, { dish_id: dish.id, quantity });
                    else if (quantity)
                        await s.carts.add(s.key, s.policy, { dish_id: dish.id, quantity });
                    await q('DELETE FROM group_lines WHERE group_id=$1 AND user_id=$2 AND dish_id=$3', [g.id, user, dish.id]);
                    if (action.quantity)
                        await q('INSERT INTO group_lines(group_id,user_id,dish_id,quantity) VALUES($1,$2,$3,$4)', [g.id, user, dish.id, action.quantity]);
                    return view(q, g, user);
                }
                if (g.owner_id !== user)
                    throw new GroupError('OWNER_REQUIRED');
                if (action.action === 'preview')
                    return { ...await view(q, g, user), preview: await s.orders.preview(s.key, s.policy) };
                const placed = await s.orders.place(s.key, s.policy, { confirmation_id: action.confirmation_id });
                if (placed.status === 'placed') {
                    g.order_id = placed.order.order_id;
                    await q('UPDATE group_orders SET order_id=$2 WHERE id=$1', [g.id, g.order_id]);
                    return { ...await view(q, g, user), checkout: placed };
                }
                return { ...await view(q, g, user), preview: placed, checkout: { status: placed.status } };
            });
        }
    };
}
