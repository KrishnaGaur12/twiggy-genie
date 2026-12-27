import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { cartService, type Transaction } from '../packages/core/src/cart';
import { orderService } from '../packages/core/src/orders';
import { getMenu } from '../packages/core/src/menu';
import { searchRestaurants, restaurantInput } from '../packages/mcp/search';
import { places, menus } from '../packages/core/src/catalogue';
const bridge = vi.hoisted(() => ({ run: async (_tools: Record<string, any>): Promise<void> => { }, call: async (_input: any) => ({}) as any, fail: false, stallUsage: false }));
vi.mock('@ai-sdk/mcp', () => ({ createMCPClient: async () => ({ close: async () => { }, callTool: (input: any) => bridge.call(input), tools: async () => Object.fromEntries(['search_restaurants', 'get_menu', 'add_to_cart', 'view_cart', 'update_cart_item', 'preview_order', 'track_order', 'get_order_history'].map(name => [name, {}])) }) }));
vi.mock('ai', async (original) => ({ ...await original<typeof import('ai')>(), streamText: ({ tools }: any) => ({
        fullStream: (async function* () { await bridge.run(tools); if (bridge.fail)
            yield { type: 'error' };
        else
            yield { type: 'text-delta', text: 'Review the verified preview before confirming.' }; })(), totalUsage: bridge.stallUsage ? new Promise(() => {}) : Promise.resolve({ inputTokens: 100, outputTokens: 20 })
    }) }));
import { runTurn, type TurnTelemetry } from '../packages/agent/src/runner';
const db = new PGlite();
const query = async (sql: string, args: unknown[] = []) => { const res = await db.query(sql, args); return { rows: res.rows, rowCount: res.rows.length }; };
const pool = { query: async () => { throw Error('A second pool connection must not be acquired during a turn'); }, connect: async () => ({ query, release() { } }) } as unknown as Pool;
const nested: Transaction = async (work) => work(async (sql, args) => (await db.query(sql, args)).rows);
const carts = cartService(nested), orders = orderService(nested, 1);
let current = '';
const profile = { city: 'Bengaluru', diet: 'veg' as const, allergens: [], address_line: 'Synthetic address', default_budget: 5000 };
const venue = [...places.values()].find(p => p.is_open && p.city === 'Bengaluru' && (menus.get(p.id) ?? []).some(d => d.veg_type === 'veg' && d.spice_level >= 3) && (menus.get(p.id) ?? []).some(d => d.veg_type === 'veg' && d.spice_level <= 1))!;
const spicy = (menus.get(venue.id) ?? []).find(d => d.veg_type === 'veg' && d.spice_level >= 3)!;
const mild = (menus.get(venue.id) ?? []).find(d => d.veg_type === 'veg' && d.spice_level <= 1)!;
beforeAll(async () => {
    await db.exec('CREATE TABLE "user"(id uuid PRIMARY KEY)');
    for (const name of ['profiles', 'cart', 'orders', 'tokens', 'chat'])
        await db.exec(await readFile('packages/db/' + name + '.sql', 'utf8'));
    bridge.call = async ({ name, arguments: args }: any) => {
        try {
            let data: any;
            if (name === 'get_menu')
                data = getMenu(args.restaurant_id, profile);
            else if (name === 'search_restaurants')
                data = searchRestaurants(profile, restaurantInput.parse(args));
            else if (name === 'view_cart')
                data = await carts.view(current, profile);
            else if (name === 'add_to_cart')
                data = await carts.add(current, profile, args);
            else if (name === 'update_cart_item')
                data = await carts.update(current, profile, args);
            else if (name === 'preview_order')
                data = await orders.preview(current, profile, args);
            else if (name === 'place_order')
                data = await orders.place(current, profile, args);
            else if (name === 'track_order')
                data = await orders.track(current, args);
            else
                throw Error('Unexpected tool');
            return { structuredContent: data };
        }
        catch (e) {
            return { isError: true, structuredContent: { code: (e as any).code ?? 'INTERNAL' } };
        }
    };
}, 30000);
afterAll(() => db.close());
async function fresh() { current = randomUUID(); bridge.fail = false; await db.query('INSERT INTO "user" VALUES($1)', [current]); await db.query('INSERT INTO user_profiles VALUES($1,$2,$3,$4,$5,$6,now())', [current, profile.city, profile.diet, [], profile.address_line, profile.default_budget]); }
async function turn(message: string, plan?: (tools: Record<string, any>) => Promise<void>) { if (plan)
    bridge.run = plan; const events: {
    type: string;
    data: any;
}[] = []; let telemetry: TurnTelemetry | undefined; await runTurn(pool, current, message, 'http://localhost:3000', 'test-secret-for-pending-confirmation-12345', (type, data) => events.push({ type, data }), { onTelemetry: t => { telemetry = t; } }); return { events, telemetry }; }
async function initial(t: Record<string, any>) { await t.get_menu.execute({ restaurant_id: venue.id }); await t.add_to_cart.execute({ dish_id: spicy.id, quantity: 1 }); await t.preview_order.execute({}); }
test('make it two, yes-but-edit, less-spicy swap and removal use fresh previews without placing early', async () => {
    await fresh();
    await turn('Add one spicy vegetarian dish and preview', initial);
    await turn('yes but make it two', async (t) => { await t.view_cart.execute({}); await t.update_cart_item.execute({ dish_id: spicy.id, quantity: 2 }); await t.preview_order.execute({}); });
    expect((await carts.view(current, profile)).items[0].quantity).toBe(2);
    await expect(orders.track(current)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const swapped = await turn('Swap it for something less spicy at the same restaurant', async (t) => { await t.get_menu.execute({ restaurant_id: venue.id }); expect(await t.update_cart_item.execute({ dish_id: spicy.id, quantity: 2, replace_with_dish_id: spicy.id })).toMatchObject({ isError: true }); await t.update_cart_item.execute({ dish_id: spicy.id, quantity: 2, replace_with_dish_id: mild.id }); await t.preview_order.execute({}); });
    expect(swapped.events.some(e => e.type === 'preview')).toBe(true);
    const cart = await carts.view(current, profile);
    expect(cart.items[0]).toMatchObject({ dish_id: mild.id, quantity: 2 });
    expect(mild.spice_level).toBeLessThan(spicy.spice_level);
    const placed = await turn('yes');
    expect(placed.events.some(e => e.type === 'order')).toBe(true);
    expect(placed.telemetry?.modelCalled).toBe(false);
    await fresh();
    await turn('Add one dish', initial);
    await turn('Remove it', async (t) => { await t.update_cart_item.execute({ dish_id: spicy.id, quantity: 0 }); });
    expect((await carts.view(current, profile)).items).toHaveLength(0);
    expect((await turn('yes')).events.find(e => e.type === 'text')?.data).toContain('no pending preview');
});
test('clarifies once, then preserves hard budget and allergens across a follow-up', async () => {
    await fresh();
    const first = await turn('something nice', async (t) => { await t.ask_user.execute({ question: 'Which cuisine would you like?', options: ['South Indian', 'Healthy'] }); await t.ask_user.execute({ question: 'Another unnecessary question?', options: ['A', 'B'] }); });
    expect(first.events.filter(e => e.type === 'options')).toHaveLength(1);
    await turn('no peanuts under 300', async (t) => { await t.search_restaurants.execute({ cuisine: 'South Indian' }); });
    await turn('actually under 500', async (t) => { await t.search_restaurants.execute({ cuisine: 'South Indian' }); });
    const row = (await db.query<{
        constraints: {
            maxTotal: number;
            allergens: string[];
        };
    }>('SELECT constraints FROM chat_state WHERE user_id=$1', [current])).rows[0];
    expect(row.constraints).toMatchObject({ maxTotal: 300, allergens: ['peanut'] });
});
test('a model failure after no matches returns a safe explanation; after preview it retains confirmation without auto-order', async () => {
    await fresh();
    bridge.fail = true;
    const absent = await turn('Find a missing dish', async (t) => { await t.search_restaurants.execute({ query: 'NoSuchDishAnywhere' }); });
    expect(absent.events.find(e => e.type === 'text')?.data).toContain('No safe match');
    expect(absent.telemetry?.usageAvailable).toBe(false);
    await fresh();
    bridge.fail = true;
    const preview = await turn('Add a dish and preview', initial);
    expect(preview.events.some(e => e.type === 'preview')).toBe(true);
    await expect(orders.track(current)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect((await turn('yes')).events.some(e => e.type === 'order')).toBe(true);
});
test('a missing named restaurant cannot be silently replaced by a different venue', async () => {
    await fresh();
    const result = await turn('Order from A Missing Restaurant, whatever they recommend', async (t) => {
        await t.get_menu.execute({ restaurant_id: venue.id });
        const added = await t.add_to_cart.execute({ dish_id: spicy.id, quantity: 1 });
        expect(added).toMatchObject({ isError: true });
    });
    expect((await carts.view(current, profile)).items).toHaveLength(0);
    expect(result.events.some(e => e.type === 'order')).toBe(false);
});


test('interrupted model after a cart edit preserves a validated preview without ordering', async () => {
    await fresh();
    bridge.fail = true;
    const result = await turn('Add a spicy vegetarian dish', async (tools) => {
        await tools.get_menu.execute({ restaurant_id: venue.id });
        await tools.add_to_cart.execute({ dish_id: spicy.id, quantity: 1 });
    });
    expect(result.events.some(e => e.type === 'preview')).toBe(true);
    expect(result.events.some(e => e.type === 'order')).toBe(false);
    await expect(orders.track(current)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect((await turn('yes')).events.some(e => e.type === 'order')).toBe(true);
});

test('read-only MCP calls retry once but cart writes never replay', async () => {
    await fresh();
    const original = bridge.call;
    let reads = 0, writes = 0;
    bridge.call = async (input: any) => {
        if (input.name === 'view_cart' && ++reads === 1) throw Error('transient');
        if (input.name === 'add_to_cart') { writes++; throw Error('uncertain write'); }
        return original(input);
    };
    try {
        await expect(turn('Add a dish', async (tools) => {
            await tools.view_cart.execute({});
            await tools.get_menu.execute({ restaurant_id: venue.id });
            await tools.add_to_cart.execute({ dish_id: spicy.id, quantity: 1 });
        })).rejects.toThrow('uncertain write');
        expect(reads).toBe(2);
        expect(writes).toBe(1);
    } finally { bridge.call = original; }
});

test('a numbered named order cannot preview a different dish or quantity', async () => {
    await fresh();
    const result = await turn('order 10 paneer biryanis for the office', async (tools) => {
        await tools.get_menu.execute({ restaurant_id: venue.id });
        expect(await tools.add_to_cart.execute({ dish_id: spicy.id, quantity: 10 })).toMatchObject({ isError: true });
        expect(await tools.preview_order.execute({})).toMatchObject({ isError: true });
    });
    expect(result.events.some(e => e.type === 'preview')).toBe(false);
    expect((await carts.view(current, profile)).items).toHaveLength(0);
});

test('a disconnected telemetry consumer cannot prevent turn cleanup', async () => {
    await fresh();
    await expect(runTurn(pool, current, 'yes', 'http://localhost:3000', 'test-secret-for-pending-confirmation-12345', () => {}, {
        onTelemetry: () => { throw Error('stream closed'); }
    })).resolves.toBeUndefined();
});

test('standalone quantity edits clarify empty carts and use a new preview without a model', async () => {
    await fresh();
    const unexpected = async () => { throw Error('Unexpected model request'); };
    const empty = await turn('make it two', unexpected);
    expect(empty.telemetry?.askedUser).toBe(true);
    expect(empty.events.find(e => e.type === 'text')?.data).toContain('?');
    await turn('Add a dish', initial);
    const result = await turn('make it two', unexpected);
    expect(result.telemetry?.modelCalled).toBe(false);
    expect(result.events.find(e => e.type === 'preview')?.data.items[0].quantity).toBe(2);
    expect(result.events.some(e => e.type === 'order')).toBe(false);
    expect((await turn('yes')).events.find(e => e.type === 'order')?.data.items[0].quantity).toBe(2);
});

test('doubling a dish above a hard cap keeps the cart and clears approval', async () => {
    await fresh();
    const first = await turn('Add a dish at most ' + spicy.price, initial);
    expect(first.telemetry?.previewed).toBe(true);
    const edit = await turn('make it two', async () => { throw Error('Unexpected model request'); });
    expect(edit.events.find(e => e.type === 'text')?.data).toContain('exceeds your limit');
    expect((await carts.view(current, profile)).items[0].quantity).toBe(1);
    expect((await turn('yes')).events.find(e => e.type === 'text')?.data).toContain('no pending preview');
});

test('an ambiguous quantity edit leaves both dishes untouched and revokes approval', async () => {
    await fresh();
    await turn('Add two different dishes', async tools => {
        await tools.get_menu.execute({ restaurant_id: venue.id });
        for (const dish of [spicy, mild]) await tools.add_to_cart.execute({ dish_id: dish.id, quantity: 1 });
        await tools.preview_order.execute({});
    });
    const result = await turn('make it two', async () => { throw Error('Unexpected model request'); });
    expect(result.telemetry?.askedUser).toBe(true);
    expect((await carts.view(current, profile)).items.map(item => item.quantity)).toEqual([1, 1]);
    expect((await turn('yes')).events.find(e => e.type === 'text')?.data).toContain('no pending preview');
});

test('a failed follow-up cannot approve the old preview', async () => {
    await fresh();
    await turn('Add one', initial);
    await expect(turn('Change the dish', async () => { throw Error('interrupted'); })).rejects.toThrow();
    expect((await turn('yes')).events.find(e => e.type === 'text')?.data).toContain('no pending preview');
    await expect(orders.track(current)).rejects.toMatchObject({ code: 'NOT_FOUND' });
});

test('clarification stops cart actions and survives a provider interruption', async () => {
    await fresh();
    bridge.fail = true;
    const result = await turn('something nice', async tools => {
        await tools.ask_user.execute({ question: 'Which cuisine?', options: ['Indian', 'Chinese'] });
        expect(await tools.add_to_cart.execute({ dish_id: spicy.id, quantity: 1 })).toMatchObject({ isError: true });
    });
    expect(result.events.find(e => e.type === 'text')?.data).toContain('Which cuisine?');
    expect((await carts.view(current, profile)).items).toHaveLength(0);
});

test('diet labels are filters while named food stays searchable', async () => {
    await fresh();
    const original = bridge.call;
    const searches: Record<string, unknown>[] = [];
    bridge.call = async input => {
        if (input.name === 'search_restaurants') searches.push(input.arguments);
        return original(input);
    };
    try {
        await turn('Jain food, gluten free', async tools => {
            await tools.search_restaurants.execute({ cuisine: 'Jain', query: 'gluten-free' });
            await tools.search_restaurants.execute({ query: 'Jain paneer' });
        });
        expect(searches[0]).toEqual({ veg_only: true, exclude_allergens: ['gluten'] });
        expect(searches[1]).toMatchObject({ query: 'Jain paneer', exclude_allergens: ['gluten'] });
    } finally { bridge.call = original; }
});

test('a stalled usage report cannot prevent a verified preview or lock the next turn', async () => {
    await fresh();
    bridge.stallUsage = true;
    try {
        const result = await turn('Add a dish', initial);
        expect(result.telemetry?.usageAvailable).toBe(false);
        expect(result.events.at(-1)?.type).toBe('done');
        expect(result.events.some(e => e.type === 'order')).toBe(false);
        expect((await turn('yes')).events.filter(e => e.type === 'order')).toHaveLength(1);
    } finally { bridge.stallUsage = false; }
}, 4000);

test('empty search is explained and a later match clears that outcome', async () => {
    await fresh();
    const empty = await turn('Find a missing dish', async tools => {
        await tools.search_restaurants.execute({ query: 'NoSuchDishAnywhere' });
    });
    expect(empty.events.filter(e => e.type === 'text').map(e => e.data).join('')).toContain('No restaurants matched');
    expect(empty.events.some(e => e.type === 'preview')).toBe(false);
    await fresh();
    const expanded = await turn('Show other options too', async tools => {
        await tools.search_restaurants.execute({ query: 'NoSuchDishAnywhere' });
        await tools.search_restaurants.execute({});
    });
    expect(expanded.events.filter(e => e.type === 'text').map(e => e.data).join('')).not.toContain('No restaurants matched');
});
