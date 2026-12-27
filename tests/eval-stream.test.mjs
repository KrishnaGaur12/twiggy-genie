import { expect, test, vi, afterEach } from 'vitest';
import { readChatEvents, committedTurn, sendRequest } from '../evals/stream.mjs';

function stream(parts, close = false) {
  return new Response(new ReadableStream({
    start(controller) {
      for (const text of parts) controller.enqueue(new TextEncoder().encode(text));
      if (close) controller.close();
    }
  }));
}

test('reads split records and returns after done and usage even when HTTP stays open', async () => {
  const response = stream(['{"type":"heart', 'beat"}\n{"type":"done"}\n', '{"type":"usage"}\n']);
  expect((await readChatEvents(response)).map(e => e.type)).toEqual(['heartbeat', 'done', 'usage']);
}, 1000);

test('a committed turn can finish without late telemetry', async () => {
  expect(await readChatEvents(stream(['{"type":"done"}\n']), 10)).toEqual([{ type: 'done' }]);
});

test('a truncated preview never gains a completion marker', async () => {
  const events = await readChatEvents(stream(['{"type":"preview"}\n'], true));
  expect(events).toEqual([{ type: 'preview' }]);
  await expect(readChatEvents(stream(['{"type":"pre'], true))).rejects.toThrow();
});

test('an error after a preview terminates the stream without waiting for EOF', async () => {
  const events = await readChatEvents(stream(['{"type":"preview"}\n{"type":"error"}\n']));
  expect(events.at(-1).type).toBe('error');
}, 1000);

afterEach(() => vi.unstubAllGlobals());

test('only the matching committed reply can recover an interrupted response', () => {
  const messages = [{ role: 'user', content: 'yes' }, { role: 'assistant', content: 'Confirmed' }];
  expect(committedTurn({ messages }, 1, 'yes')?.text).toBe('Confirmed');
  expect(committedTurn({ messages }, 2, 'yes')).toBeNull();
  expect(committedTurn({ messages }, 1, 'add one')).toBeNull();
  expect(committedTurn({ messages: messages.slice(0, 1) }, 1, 'yes')).toBeNull();
});

test('saved previews require active confirmation, items, total and valid expiry', () => {
  const state = {
    messages: [{ role: 'user', content: 'add one' }, { role: 'assistant', content: 'Review' }],
    has_pending: true,
    pending_preview: { items: [{ quantity: 1 }], total: 150, expires_at: new Date(Date.now() + 60000).toISOString() }
  };
  expect(committedTurn(state, 1, 'add one').preview.total).toBe(150);
  expect(committedTurn({ ...state, has_pending: false }, 1, 'add one')).toBeNull();
  state.pending_preview.expires_at = new Date(0).toISOString();
  expect(committedTurn(state, 1, 'add one')).toBeNull();
});

test('a reset after dispatch never retries a write', async () => {
  const broken = vi.fn().mockRejectedValue(new Error('reset', { cause: { code: 'ECONNRESET' } }));
  vi.stubGlobal('fetch', broken);
  await expect(sendRequest('/api/chat', { method: 'POST' })).rejects.toThrow('reset');
  expect(broken).toHaveBeenCalledTimes(1);
});

test('a DNS lookup failure before dispatch can reconnect once', async () => {
  const request = vi.fn().mockRejectedValueOnce(new Error('dns', { cause: { code: 'EAI_AGAIN' } }))
    .mockResolvedValueOnce(new Response('ok'));
  vi.stubGlobal('fetch', request);
  expect((await sendRequest('/api/chat', { method: 'POST' })).ok).toBe(true);
  expect(request).toHaveBeenCalledTimes(2);
});
