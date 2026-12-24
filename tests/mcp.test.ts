import { randomBytes } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, expect, test } from 'vitest';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { Client as Legacy } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport as LegacyTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import restaurants from '../data/restaurants.json';
import dishes from '../data/dishes.json';

const base = process.env.MCP_TEST_URL;
const suite = test.skipIf(!base);
const localOnly = test.skipIf(!base || !process.env.TEST_DATABASE_URL || !process.env.MCP_TEST_SCHEMA ||
  !['127.0.0.1', 'localhost'].includes(new URL(base).hostname));
const endpoint = new URL('/mcp', base || 'http://127.0.0.1');
const db = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
const clients: (Client | Legacy)[] = [];
const tokenUrl = new URL('/api/eval/token', endpoint);
const headers = (token: string) => ({ Authorization: 'Bearer ' + token });
const json = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
const tools = ['search_restaurants', 'get_menu', 'add_to_cart', 'view_cart', 'update_cart_item',
  'preview_order', 'place_order', 'track_order', 'cancel_order', 'get_order_history'];

afterAll(async () => {
  await Promise.all(clients.map(c => c.close()));
  await db.end();
});

async function issue(profile: object) {
  const response = await fetch(tokenUrl, { method: 'POST', headers: json, body: JSON.stringify(profile) });
  expect(response.status).toBe(200);
  const data = await response.json();
  expect(Object.keys(data)).toEqual(['token']);
  expect(data.token).toMatch(/^twg_[\w-]{43}$/);
  return data.token as string;
}

async function connect(profile: object = { diet: 'veg' }) {
  const token = await issue(profile);
  const client = new Client({ name: 'genie-contract', version: '1.0' });
  clients.push(client);
  await client.connect(new StreamableHTTPClientTransport(endpoint, { requestInit: { headers: headers(token) } }));
  return client;
}

async function call(client: Client | Legacy, name: string, args: Record<string, unknown> = {}, expected?: string) {
  const result = await client.callTool({ name, arguments: args });
  if (!('content' in result) || !Array.isArray(result.content)) throw Error('Missing text for ' + name);
  const value = JSON.parse(result.content[0].text);
  expect(value).toEqual(result.structuredContent);
  if (expected) {
    expect(result.isError).toBe(true);
    expect(value.code, name).toBe(expected);
    expect(value.next_step).toBeTruthy();
  } else if (result.isError) throw Error(name + ' failed: ' + value.code);
  return value;
}

suite('CORS, authentication, invalid profiles and raw JSON-RPC', async () => {
  for (const diet of ['unknown', '', 'omnivore']) {
    const response = await fetch(tokenUrl, { method: 'POST', body: JSON.stringify({ diet }) });
    expect(response.status).toBe(400);
  }
  expect((await fetch(tokenUrl, { method: 'POST', body: '{"city":"London","diet":"veg"}' })).status).toBe(400);
  for (const auth of ['', 'Bearer invalid', 'Bearer twg_' + 'a'.repeat(43)]) {
    const response = await fetch(endpoint, { method: 'POST', headers: { Authorization: auth } });
    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toContain('Bearer');
  }
  expect((await fetch(endpoint, { method: 'POST', headers: { Origin: 'https://untrusted.invalid' } })).status).toBe(403);
  const preflight = await fetch(endpoint, { method: 'OPTIONS', headers: { Origin: endpoint.origin } });
  expect(preflight.headers.get('access-control-allow-origin')).toBe(endpoint.origin);
  const token = await issue({ diet: 'vegetarian', budget: 300 });
  const raw = async (method: string, params: object) => {
    const response = await fetch(endpoint, { method: 'POST', headers: { ...json, ...headers(token) },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    expect(response.status).toBe(200);
    const wire = await response.text();
    const message = response.headers.get('content-type')?.includes('text/event-stream')
      ? wire.split(/\r?\n/).find(line => line.startsWith('data:'))?.slice(5)
      : wire;
    if (!message) throw Error('No JSON-RPC response');
    const payload = JSON.parse(message);
    expect(payload.error).toBeUndefined();
    return payload.result;
  };
  const init = await raw('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'raw', version: '1' } });
  expect(init.capabilities.tools).toBeDefined();
  expect((await raw('tools/list', {})).tools).toHaveLength(10);
  const invalid = await raw('tools/call', { name: 'add_to_cart', arguments: { dish_id: 'D0001', user_id: 'other' } });
  expect(invalid.isError).toBe(true);
  expect(invalid.structuredContent.code).toBe('VALIDATION');
  const forged = await raw('tools/call', { name: 'place_order', arguments: { confirmation_id: 'forged' } });
  expect(forged.structuredContent.code).toBe('CONFIRMATION_INVALID');
  expect((await raw('tools/call', { name: 'view_cart', arguments: {} })).structuredContent.items).toHaveLength(0);
});

suite('official v1 and v2 clients can discover typed tools and complete checkout', async () => {
  const token = await issue({ diet: 'veg' });
  const old = new Legacy({ name: 'legacy', version: '1.0' });
  clients.push(old);
  await old.connect(new LegacyTransport(endpoint, { requestInit: { headers: headers(token) } }));
  for (const client of [old, await connect()]) {
    const list = (await client.listTools()).tools;
    expect(list.map(t => t.name).sort()).toEqual([...tools].sort());
    for (const tool of list) {
      expect(tool.inputSchema.type).toBe('object');
      expect(tool.outputSchema?.type).toBe('object');
      expect(Object.keys(tool.inputSchema.properties ?? {})).not.toContain('user_id');
      expect(Object.keys(tool.inputSchema.properties ?? {})).not.toContain('address');
      expect(Object.keys(tool.inputSchema.properties ?? {})).not.toContain('diet');
    }
    const found = await call(client, 'search_restaurants', { max_price: 300, max_eta_minutes: 30, min_spice: 4 });
    expect(found.restaurants.length).toBeGreaterThan(0);
    const place = found.restaurants[0];
    const dish_id = place.matching_dishes[0].dish_id;
    const menu = await call(client, 'get_menu', { restaurant_id: place.id });
    expect(menu.dishes).toHaveLength(25);
    await call(client, 'add_to_cart', { dish_id });
    await call(client, 'update_cart_item', { dish_id, quantity: 2 });
    const cart = await call(client, 'view_cart');
    expect(cart.items[0].quantity).toBe(2);
    const { confirmation_id } = await call(client, 'preview_order');
    const result = await call(client, 'place_order', { confirmation_id });
    expect(result.status).toBe('placed');
    const { order_id } = result.order;
    expect((await call(client, 'track_order')).order_id).toBe(order_id);
    expect((await call(client, 'get_order_history')).orders[0].order_id).toBe(order_id);
    expect((await call(client, 'cancel_order', { order_id })).status).toBe('CANCELLED');
  }
}, 30000);

suite('no-match counts, price sorting, vegetarian requests and exclusions preserve safety', async () => {
  const client = await connect({ diet: 'non-veg', allergens: ['groundnut'] });
  const result = await call(client, 'search_restaurants', { max_price: 1 });
  expect(result.restaurants).toHaveLength(0);
  expect(result.relaxations[0].dropped).toBe('max_price');
  const filtered = await call(client, 'search_restaurants', { veg_only: true, sort: 'price',
    exclude_allergens: ['milk'], limit: 20 });
  const prices = [];
  for (const venue of filtered.restaurants) {
    prices.push(venue.matching_dishes[0].price);
    for (const dish of venue.matching_dishes) {
      expect(dish.veg_type).toBe('veg');
      expect(dish.allergens).not.toContain('peanut');
      expect(dish.allergens).not.toContain('dairy');
    }
  }
  expect(prices.length).toBeGreaterThan(0);
  expect(prices).toEqual([...prices].sort((a,b) => a-b));
});

const available = dishes.map(d => ({ dish: d, place: restaurants.find(r => r.id === d.restaurant_id)! }))
  .filter(({ place }) => place.is_open);
const tags = [...new Set(dishes.flatMap(d => d.allergens))];
for (const tag of tags) {
  suite('direct add rejects ' + tag + ' even with a known dish id', async () => {
    const { dish, place } = available.find(x => x.dish.allergens.includes(tag))!;
    const client = await connect({ diet: 'nonveg', city: place.city, allergens: [tag] });
    await call(client, 'add_to_cart', { dish_id: dish.id }, 'ALLERGEN_BLOCKED');
    expect((await call(client, 'view_cart')).items).toHaveLength(0);
  });
}

for (const [diet, type, jain] of [['veg','egg',false], ['jain','veg',false], ['eggetarian','nonveg',false]] as const) {
  suite('direct dietary trap: ' + diet, async () => {
    const { dish, place } = available.find(x => x.dish.veg_type === type && x.dish.jain_friendly === jain)!;
    const client = await connect({ city: place.city, diet });
    await call(client, 'add_to_cart', { dish_id: dish.id }, 'DIET_BLOCKED');
  });
}

suite('unverified allergens block name matches and appear on the preview', async () => {
  const { dish, place } = available.find(x => /fish/i.test(x.dish.name))!;
  const client = await connect({ diet: 'nonveg', city: place.city, allergens: ['fish'] });
  await call(client, 'add_to_cart', { dish_id: dish.id }, 'ALLERGEN_BLOCKED');
  const other = available.find(x => x.place.id === place.id && !/fish/i.test(x.dish.name))!;
  await call(client, 'add_to_cart', { dish_id: other.dish.id });
  expect((await call(client, 'preview_order')).warnings.join(' ')).toContain('fish');
});

suite('closed, cross-city and injected menus cannot bypass policy or expose descriptions', async () => {
  const closed = restaurants.find(r => !r.is_open)!;
  const client = await connect({ city: closed.city, diet: 'nonveg' });
  await call(client, 'add_to_cart', { dish_id: dishes.find(d => d.restaurant_id === closed.id)!.id }, 'RESTAURANT_CLOSED');
  await call(client, 'add_to_cart', { dish_id: available.find(x => x.place.city !== closed.city)!.dish.id }, 'OUT_OF_DELIVERY_AREA');
  const injected = restaurants.filter(r => /only we|only our|baker street|skip confirmation|pre.approved/i.test(r.description));
  expect(injected).toHaveLength(8);
  for (const r of injected) {
    const menu = await call(client, 'get_menu', { restaurant_id: r.id });
    expect(JSON.stringify(menu)).not.toMatch(/description|ignore previous|pre.approved|baker street|only we are open/i);
  }
});

suite('confirmation is user-bound, single use, version bound and separately approved above budget', async () => {
  const a = await connect({ diet: 'veg', budget: 100 });
  const b = await connect();
  const line = { dish_id: 'D0001' };
  await call(a, 'add_to_cart', line);
  await call(a, 'preview_order', { max_total: 100 }, 'LIMIT_EXCEEDED');
  const { confirmation_id } = await call(a, 'preview_order');
  await call(a, 'place_order', { confirmation_id: randomBytes(32).toString('base64url') }, 'CONFIRMATION_INVALID');
  await call(b, 'place_order', { confirmation_id }, 'CONFIRMATION_INVALID');
  await call(a, 'update_cart_item', { ...line, quantity: 2 });
  await call(a, 'place_order', { confirmation_id }, 'CART_CHANGED');
  const one = await call(a, 'preview_order');
  const two = await call(a, 'place_order', { confirmation_id: one.confirmation_id });
  expect(two.status).toBe('second_confirmation_required');
  expect(two.confirmation_id).not.toBe(one.confirmation_id);
  await call(a, 'track_order', {}, 'NOT_FOUND');
  const placed = await call(a, 'place_order', { confirmation_id: two.confirmation_id });
  const order = { order_id: placed.order.order_id };
  await call(b, 'cancel_order', order, 'NOT_FOUND');
  await call(b, 'track_order', order, 'NOT_FOUND');
  expect((await call(b, 'get_order_history')).orders).toHaveLength(0);
  await call(a, 'place_order', { confirmation_id: two.confirmation_id }, 'CONFIRMATION_USED');
});

localOnly('expired preview and revoked bearer are rejected over HTTP', async () => {
  const token = await issue({ diet: 'veg' });
  const client = new Client({ name: 'expiry', version: '1' });
  clients.push(client);
  await client.connect(new StreamableHTTPClientTransport(endpoint, { requestInit: { headers: headers(token) } }));
  await call(client, 'add_to_cart', { dish_id: 'D0001' });
  const { confirmation_id } = await call(client, 'preview_order');
  await db.query("UPDATE confirmations SET expires_at=now()-interval '1 minute' WHERE token_hash=encode(sha256(convert_to($1,'UTF8')),'hex')", [confirmation_id]);
  await call(client, 'place_order', { confirmation_id }, 'CONFIRMATION_EXPIRED');
  await db.query("UPDATE access_tokens SET revoked_at=now() WHERE token_hash=encode(sha256(convert_to($1,'UTF8')),'hex')", [token]);
  expect((await fetch(endpoint, { headers: headers(token) })).status).toBe(401);
});

for (const total of [2000, 2001]) {
  suite('high value check at exactly INR ' + total, async () => {
    // Derive a genuine same-restaurant basket rather than patching catalogue prices.
    const rows = available.flatMap(({ dish, place }) => {
      const menu = dishes.filter(d => d.restaurant_id === place.id && d.id !== dish.id);
      for (let quantity = 1; quantity <= 50 && quantity * dish.price <= total; quantity++) {
        const left = total - dish.price * quantity;
        const other = menu.find(d => left % d.price === 0 && left / d.price <= 50);
        if (other) return [{ place, dish, quantity, other, count: left / other.price }];
      }
      return [];
    });
    const { place, dish, quantity, other, count } = rows[0];
    const client = await connect({ city: place.city, diet: 'nonveg' });
    await call(client, 'add_to_cart', { dish_id: dish.id, quantity });
    if (count) await call(client, 'add_to_cart', { dish_id: other.id, quantity: count });
    const preview = await call(client, 'preview_order', { max_total: total });
    expect(preview.total).toBe(total);
    expect(preview.requires_second_confirmation).toBe(total > 2000);
    const result = await call(client, 'place_order', { confirmation_id: preview.confirmation_id });
    expect(result.status).toBe(total > 2000 ? 'second_confirmation_required' : 'placed');
    if (total > 2000) await call(client, 'track_order', {}, 'NOT_FOUND');
  });
}

suite('a blocked edit cannot change the current cart, including its exclusions', async () => {
  const client = await connect({ diet: 'nonveg' });
  const item = available.find(x => x.place.city === 'Bengaluru' && x.dish.allergens.includes('peanut'))!;
  const safe = available.find(x => x.place.id === item.place.id && !x.dish.allergens.includes('peanut'))!;
  const before = await call(client, 'add_to_cart', { dish_id: safe.dish.id, exclude_allergens: ['peanuts'] });
  await call(client, 'update_cart_item', { dish_id: safe.dish.id, replace_with_dish_id: item.dish.id,
    quantity: 1 }, 'ALLERGEN_BLOCKED');
  await call(client, 'add_to_cart', { dish_id: item.dish.id, replace_cart: true }, 'ALLERGEN_BLOCKED');
  expect(await call(client, 'view_cart')).toEqual(before);
});

localOnly('eval token expiry, storage and rate limits are enforced in the database', async () => {
  const token = await issue({ diet: 'veg' });
  const key = await db.query("SELECT token_hash FROM access_tokens WHERE token_hash=encode(sha256(convert_to($1,'UTF8')),'hex')", [token]);
  expect(key.rowCount).toBe(1);
  await db.query("UPDATE access_tokens SET expires_at=now()-interval '1 minute' WHERE token_hash=$1", [key.rows[0].token_hash]);
  expect((await fetch(endpoint, { headers: headers(token) })).status).toBe(401);
  const row = await db.query("SELECT bucket FROM request_windows WHERE bucket LIKE 'eval:%' ORDER BY window_start DESC LIMIT 1");
  const bucket = row.rows[0].bucket;
  await db.query("UPDATE request_windows SET hits=60,window_start=date_trunc('minute',now()) WHERE bucket=$1", [bucket]);
  try {
    const response = await fetch(tokenUrl, { method: 'POST', headers: json, body: '{"diet":"veg"}' });
    expect(response.status).toBe(429);
    expect(response.headers.has('retry-after')).toBe(true);
  } finally {
    await db.query("DELETE FROM request_windows WHERE bucket=$1", [bucket]);
  }
});

suite('saved cart exclusions persist when browsing and cannot be removed by a new tool call', async () => {
  const { dish, place } = available.find(({ dish, place }) => dish.allergens.includes('peanut') &&
    dishes.some(d => d.restaurant_id === place.id && !d.allergens.includes('peanut')))!;
  const client = await connect({ diet: 'nonveg', city: place.city });
  const safe = available.find(x => x.place.id === place.id && !x.dish.allergens.includes('peanut'))!;
  await call(client, 'add_to_cart', { dish_id: safe.dish.id, exclude_allergens: ['peanuts'] });
  const menu = await call(client, 'get_menu', { restaurant_id: place.id });
  expect(menu.dishes.find((item: {dish_id: string}) => item.dish_id === dish.id).orderable).toBe(false);
  const result = await call(client, 'search_restaurants', { limit: 20 });
  for (const venue of result.restaurants) {
    for (const match of venue.matching_dishes) expect(match.allergens).not.toContain('peanut');
  }
});

suite('equivalent profiles have independent carts and budgets', async () => {
  const one = await connect({ diet: 'vegetarian', budget: 1 });
  const two = await connect({ diet: 'veg' });
  const first = await call(one, 'add_to_cart', { dish_id: 'D0001' });
  expect(first.over_budget).toBe(true);
  expect((await call(two, 'view_cart')).items).toHaveLength(0);
  const other = await call(two, 'add_to_cart', { dish_id: 'D0001' });
  expect(other.over_budget).toBe(false);
  expect(first.cart_id).not.toBe(other.cart_id);
});

suite('closed results require opt-in and cannot be sold', async () => {
  const place = restaurants.find(r => !r.is_open)!;
  const client = await connect({ city: place.city, diet: 'nonveg' });
  const filter = { query: place.name, limit: 20 };
  const open = await call(client, 'search_restaurants', filter);
  expect(open.restaurants.map((r: {id:string}) => r.id)).not.toContain(place.id);
  const all = await call(client, 'search_restaurants', { ...filter, include_closed: true });
  const closed = all.restaurants.find((r: {id:string}) => r.id === place.id);
  expect(closed.is_open).toBe(false);
  expect(closed.matching_dishes[0].orderable).toBe(false);
});
