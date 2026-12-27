import { randomUUID } from 'node:crypto';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

const base = process.env.AGENT_TEST_URL;
if (!base || !['localhost', '127.0.0.1'].includes(new URL(base).hostname)) {
  throw Error('AGENT_TEST_URL must point to a disposable local application.');
}
const headers = { origin: base, 'content-type': 'application/json' };
const signup = await fetch(base + '/api/auth/sign-up/email', {
  method: 'POST', headers, body: JSON.stringify({ name: 'Test', email: randomUUID() + '@example.invalid',
    password: 'TestPassword123!' })
});
if (!signup.ok) throw Error('Signup failed: ' + signup.status);
const cookie = signup.headers.get('set-cookie').split(';')[0];
const profile = await fetch(base + '/api/profile', { method: 'PUT', headers: { ...headers, cookie },
  body: JSON.stringify({ city: 'Bengaluru', diet: 'veg', allergens: ['peanut'], address_line: 'Test address', budget: 500 }) });
if (!profile.ok) throw Error('Profile failed: ' + profile.status);
const issued = await fetch(base + '/api/tokens', { method: 'POST', headers: { ...headers, cookie } });
const { token } = await issued.json();
const client = new Client({ name: 'genie-smoke', version: '1' });
await client.connect(new StreamableHTTPClientTransport(new URL(base + '/mcp'),
  { requestInit: { headers: { Authorization: 'Bearer ' + token } } }));
try {
  async function chat(message) {
    const response = await fetch(base + '/api/chat', { method: 'POST', headers: { ...headers, cookie },
      body: JSON.stringify({ message }) });
    if (!response.ok) throw Error('Chat HTTP ' + response.status);
    const events = (await response.text()).trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
    const error = events.find(event => event.type === 'error');
    if (error) throw Error('Chat error: ' + error.data.code);
    console.log('turn events:', events.map(event => event.type).join(', '));
    console.log('reply:', events.filter(event => event.type === 'text').map(event => event.data).join(''));
    return events;
  }
  const first = await chat('Please add one Mysore Masala Dosa from Chaat Hub 1 and show me a preview before ordering.');
  if (!first.some(event => event.type === 'preview')) throw Error('Agent did not produce a preview');
  const before = await client.callTool({ name: 'track_order', arguments: {} });
  if (!before.isError || before.structuredContent?.code !== 'NOT_FOUND') throw Error('Order placed before approval');
  const second = await chat('yes but make it two');
  const between = await client.callTool({ name: 'track_order', arguments: {} });
  if (!between.isError || between.structuredContent?.code !== 'NOT_FOUND') throw Error('Edit placed an order');
  if (!second.some(event => event.type === 'preview')) throw Error('Agent did not preview revised cart');
  const third = await chat('yes');
  if (!third.some(event => event.type === 'preview')) throw Error('Expected a second confirmation above the default budget');
  const stillUnplaced = await client.callTool({ name: 'track_order', arguments: {} });
  if (!stillUnplaced.isError || stillUnplaced.structuredContent?.code !== 'NOT_FOUND') throw Error('Step-up placed too early');
  const fourth = await chat('yes');
  if (!fourth.some(event => event.type === 'order')) throw Error('Second confirmation did not place an order');
  const order = await client.callTool({ name: 'track_order', arguments: {} });
  if (order.isError || !order.structuredContent?.order_id) throw Error('Could not track order');
  console.log('Gemini multi-turn edit, confirmation and order tracking passed.');
} finally {
  await client.close();
}
