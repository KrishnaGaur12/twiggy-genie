import { afterEach, expect, test, vi } from 'vitest';
import { appendReply, trackingMessages, speakReply } from '../apps/web/lib/chat-features';
import { weatherSuggestion } from '../apps/web/lib/weather';
import { GET } from '../apps/web/app/api/weather/route';
afterEach(() => vi.unstubAllGlobals());
test('tracking reconnects do not duplicate chat messages and streaming targets its own bubble', () => {
    const seen = new Set<string>();
    const order = { order_id: 'order-1', status: 'PREPARING', events: [{ status: 'PLACED', at: '1' }, { status: 'ACCEPTED', at: '2' }, { status: 'PREPARING', at: '3' }] };
    const updates = trackingMessages(order, seen);
    expect(updates).toHaveLength(3);
    expect(trackingMessages(order, seen)).toEqual([]);
    const messages = appendReply([{ id: 'reply', role: 'assistant', content: 'Hello' }, ...updates], 'reply', ' there');
    expect(messages[0].content).toBe('Hello there');
    expect(messages.at(-1)?.content).toContain('prepared');
    expect(trackingMessages({ ...order, order_id: 'order-2' }, seen)).toHaveLength(3);
    expect(trackingMessages({ ...order, status: 'CANCELLED', events: [{ status: 'CANCELLED', at: '4' }] }, seen)[0].content).toContain('cancelled');
});
test('speech uses browser synthesis without sending or confirming a chat turn', () => {
    const speak = vi.fn(), cancel = vi.fn();
    vi.stubGlobal('window', { speechSynthesis: { speak, cancel } });
    vi.stubGlobal('SpeechSynthesisUtterance', class {
        text: string;
        lang = '';
        rate = 1;
        constructor(text: string) { this.text = text; }
    });
    expect(speakReply('**Preview:** ₹250. Confirm only when ready.')).toBe(true);
    expect(cancel).toHaveBeenCalledOnce();
    expect(speak.mock.calls[0][0]).toMatchObject({ lang: 'en-IN', text: 'Preview: rupees 250. Confirm only when ready.' });
    speak.mockImplementation(() => { throw Error('Browser blocked speech'); });
    expect(speakReply('Hello')).toBe(false);
});
test('weather suggestions are bounded and unsupported cities never contact the provider', async () => {
    expect(weatherSuggestion(34, 0)).toContain('Hot');
    expect(weatherSuggestion(18, 1)).toContain('Rainy');
    expect(weatherSuggestion(18, 0)).toContain('Cool');
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    expect((await GET(new Request('http://local/api/weather?city=unknown'))).status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
    fetch.mockResolvedValue(Response.json({ current: { temperature_2m: 31, precipitation: 0, time: '2026-12-27T10:00' } }));
    expect((await (await GET(new Request('http://local/api/weather?city=Delhi'))).json()).suggestion).toContain('Hot');
    expect(fetch.mock.calls[0][0]).toContain('latitude=28.61');
    expect(fetch.mock.calls[0][0]).not.toContain('address');
    fetch.mockRejectedValue(Error('offline'));
    expect((await (await GET(new Request('http://local/api/weather?city=Delhi'))).json()).unavailable).toBe(true);
});
