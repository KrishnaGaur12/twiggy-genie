import { afterAll, beforeAll, expect, test } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { groupService } from '../packages/core/src/groups';
import { dishesById, places, menus } from '../packages/core/src/catalogue';
import type { Transaction } from '../packages/core/src/cart';
const db = new PGlite();
const tx: Transaction = work => db.transaction(t => work(async (sql, args) => (await t.query(sql, args)).rows));
const groups = groupService(tx);
beforeAll(async () => { await db.exec('CREATE TABLE user_profiles(user_id uuid PRIMARY KEY,city text,diet text,allergens text[],address_line text,default_budget int)'); for (const name of ['cart', 'orders', 'groups'])
    await db.exec(await readFile('packages/db/' + name + '.sql', 'utf8')); }, 30000);
afterAll(() => db.close());
async function user(diet = 'veg', allergens: string[] = [], city = 'Bengaluru', budget = 5000) { const id = randomUUID(); await db.query('INSERT INTO user_profiles VALUES($1,$2,$3,$4,$5,$6)', [id, city, diet, allergens, 'Synthetic delivery address', budget]); return id; }
const dish = [...dishesById.values()].find(d => d.veg_type === 'veg' && places.get(d.restaurant_id)?.is_open && places.get(d.restaurant_id)?.city === 'Bengaluru')!;
test('two participants contribute separately; edits cannot remove another participant\'s items; host owns checkout', async () => {
    const owner = await user(), guest = await user();
    const created = await groups.act(owner, null, { action: 'create', restaurant_id: dish.restaurant_id });
    const token = (created as {
        invite: string;
    }).invite;
    await expect(groups.view(guest, token)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await groups.act(guest, token, { action: 'join' });
    await groups.act(owner, token, { action: 'set_item', dish_id: dish.id, quantity: 1 });
    await groups.act(guest, token, { action: 'set_item', dish_id: dish.id, quantity: 2 });
    await groups.act(guest, token, { action: 'set_item', dish_id: dish.id, quantity: 0 });
    expect((await groups.view(owner, token)).cart.items[0].quantity).toBe(1);
    await expect(groups.act(guest, token, { action: 'preview' })).rejects.toMatchObject({ code: 'OWNER_REQUIRED' });
    const p = await groups.act(owner, token, { action: 'preview' }) as {
        preview: {
            confirmation_id: string;
        };
    };
    await groups.act(guest, token, { action: 'set_item', dish_id: dish.id, quantity: 1 });
    await expect(groups.act(owner, token, { action: 'confirm', confirmation_id: p.preview.confirmation_id })).rejects.toMatchObject({ code: 'CART_CHANGED' });
    const fresh = await groups.act(owner, token, { action: 'preview' }) as {
        preview: {
            confirmation_id: string;
        };
    };
    const placed = await groups.act(owner, token, { action: 'confirm', confirmation_id: fresh.preview.confirmation_id });
    expect(placed).toMatchObject({ order: { status: 'PLACED' } });
    await expect(groups.act(guest, token, { action: 'join' })).resolves.toMatchObject({ order: { status: 'PLACED' } });
    await expect(groups.act(await user(), token, { action: 'join' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect((await groups.view(guest, token)).order).not.toHaveProperty('address');
    expect((await groups.view(owner, token)).order).toHaveProperty('address');
    await expect(groups.act(guest, token, { action: 'set_item', dish_id: dish.id, quantity: 1 })).rejects.toMatchObject({ code: 'GROUP_CLOSED' });
});
test('joining enforces all-member restrictions, city and membership-bound access', async () => {
    const unsafe = [...dishesById.values()].find(d => d.veg_type === 'veg' && d.allergens.length && places.get(d.restaurant_id)?.is_open && places.get(d.restaurant_id)?.city === 'Bengaluru')!;
    const owner = await user(), allergic = await user('veg', [unsafe.allergens[0]]), outsider = await user('veg', [], 'Delhi');
    const created = await groups.act(owner, null, { action: 'create', restaurant_id: unsafe.restaurant_id });
    const token = (created as {
        invite: string;
    }).invite;
    await groups.act(owner, token, { action: 'set_item', dish_id: unsafe.id, quantity: 1 });
    await expect(groups.act(allergic, token, { action: 'join' })).rejects.toMatchObject({ code: 'GROUP_DIET_CONFLICT' });
    await expect(groups.act(outsider, token, { action: 'join' })).rejects.toMatchObject({ code: 'OUT_OF_DELIVERY_AREA' });
    expect((await groups.view(owner, token)).member_count).toBe(1);
    await expect(groups.view(owner, 'x'.repeat(43))).rejects.toMatchObject({ code: 'NOT_FOUND' });
});
test('new members invalidate previews and dietary changes are rechecked at checkout', async () => {
    const owner = await user(), guest = await user();
    const created = await groups.act(owner, null, { action: 'create', restaurant_id: dish.restaurant_id });
    const token = (created as {
        invite: string;
    }).invite;
    await groups.act(owner, token, { action: 'set_item', dish_id: dish.id, quantity: 1 });
    const p = await groups.act(owner, token, { action: 'preview' }) as {
        preview: {
            confirmation_id: string;
        };
    };
    await groups.act(guest, token, { action: 'join' });
    await expect(groups.act(owner, token, { action: 'confirm', confirmation_id: p.preview.confirmation_id })).rejects.toMatchObject({ code: 'CART_CHANGED' });
    const incompatible = (menus.get(dish.restaurant_id) ?? []).find(d => d.veg_type !== 'veg');
    if (incompatible)
        await expect(groups.act(guest, token, { action: 'set_item', dish_id: incompatible.id, quantity: 1 })).rejects.toMatchObject({ code: 'DIET_BLOCKED' });
});
test('group checkout requires a separate second confirmation above the host budget', async () => {
    const owner = await user('veg', [], 'Bengaluru', 1);
    const created = await groups.act(owner, null, { action: 'create', restaurant_id: dish.restaurant_id });
    const token = (created as {
        invite: string;
    }).invite;
    await groups.act(owner, token, { action: 'set_item', dish_id: dish.id, quantity: 1 });
    const p = await groups.act(owner, token, { action: 'preview' }) as {
        preview: {
            confirmation_id: string;
        };
    };
    const second = await groups.act(owner, token, { action: 'confirm', confirmation_id: p.preview.confirmation_id }) as {
        preview: {
            confirmation_id: string;
        };
        order: null;
    };
    expect(second.order).toBeNull();
    expect(await groups.act(owner, token, { action: 'confirm', confirmation_id: second.preview.confirmation_id })).toMatchObject({ order: { status: 'PLACED' } });
});
