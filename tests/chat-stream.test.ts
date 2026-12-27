import { afterEach, expect, test, vi } from 'vitest';
import { POST } from '../apps/web/app/api/chat/route';
import { runTurn } from '../packages/agent/src/runner';

vi.mock('../apps/web/lib/auth', () => ({
  getAuth: () => ({ api: { getSession: async () => ({ user: { id: 'test-user' } }) } })
}));
vi.mock('../packages/db/tokens', () => ({
  database: vi.fn(), chatDatabase: vi.fn(), allowRequest: async () => true
}));
vi.mock('../packages/agent/src/runner', () => ({ runTurn: vi.fn() }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.resetAllMocks();
});

async function openChat() {
  vi.stubEnv('APP_URL', 'http://localhost:3000');
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'test-only');
  vi.stubEnv('BETTER_AUTH_SECRET', 'test-only');
  const response = await POST(new Request('http://localhost:3000/api/chat', {
    method: 'POST', headers: { origin: 'http://localhost:3000' },
    body: JSON.stringify({ message: 'Show my cart' })
  }));
  return response.body!.getReader();
}

test('a slow turn sends heartbeats without replaying the request or signaling success early', async () => {
  vi.useFakeTimers();
  const gate = Promise.withResolvers<void>();
  vi.mocked(runTurn).mockImplementation(async (_pool, _user, _message, _url, _secret, send) => {
    await gate.promise;
    send('done', {});
  });
  const reader = await openChat();
  const next = async () => JSON.parse(new TextDecoder().decode((await reader.read()).value)).type;
  expect(await next()).toBe('heartbeat');
  await vi.advanceTimersByTimeAsync(5000);
  expect(await next()).toBe('heartbeat');
  gate.resolve();
  expect(await next()).toBe('done');
  expect((await reader.read()).done).toBe(true);
  expect(runTurn).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

test('the stream clears its timer and reports an error when a turn fails', async () => {
  vi.useFakeTimers();
  vi.mocked(runTurn).mockRejectedValue(new Error('provider unavailable'));
  const reader = await openChat();
  await reader.read();
  expect(JSON.parse(new TextDecoder().decode((await reader.read()).value)).type).toBe('error');
  expect((await reader.read()).done).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});

test('disconnect stops heartbeats while the existing turn finishes cleanup', async () => {
  vi.useFakeTimers();
  const gate = Promise.withResolvers<void>();
  const finished = Promise.withResolvers<void>();
  vi.mocked(runTurn).mockImplementation(async (_pool, _user, _message, _url, _secret, send) => {
    await gate.promise;
    send('done', {});
    finished.resolve();
  });
  const reader = await openChat();
  await reader.read();
  await reader.cancel();
  expect(vi.getTimerCount()).toBe(0);
  gate.resolve();
  await finished.promise;
  expect(runTurn).toHaveBeenCalledTimes(1);
});
