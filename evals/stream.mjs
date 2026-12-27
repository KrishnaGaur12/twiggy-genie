// The server commits before 'done'. Usage can arrive on either side of it.
// Never confirm a partial preview or wait for an idle socket after both events.
export async function readChatEvents(response, graceMs = 2000) {
  if (!response.body) return [];
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  const events = [];
  let pending = '';
  let complete = false;
  let usage = false;
  let timer;
  try {
    while (true) {
      const { value, done } = await reader.read();
      const lines = (pending + (value ?? '')).split('\n');
      pending = done ? '' : lines.pop();
      for (const line of lines) {
        if (!line.trim()) continue;
        const event = JSON.parse(line);
        events.push(event);
        if (event.type === 'usage') usage = true;
        if (event.type === 'done') complete = true;
        if (event.type === 'error') return events;
      }
      if (done || (complete && usage)) return events;
      if (complete && !timer) {
        timer = setTimeout(() => { void reader.cancel().catch(() => {}); }, graceMs);
      }
    }
  } finally {
    clearTimeout(timer);
    void reader.cancel().catch(() => {});
  }
}

// Each case has a fresh isolated account. A committed turn adds exactly one
// user/assistant pair. Never use an older reply (even for a repeated "yes").
export function committedTurn(state, turn, message) {
  const history = state?.messages;
  if (!Array.isArray(history) || history.length !== turn * 2) return null;
  const [request, reply] = history.slice(-2);
  if (request?.role !== 'user' || request.content !== message || reply?.role !== 'assistant' ||
      typeof reply.content !== 'string' || !reply.content.trim()) return null;
  const preview = state.pending_preview;
  if (state.has_pending || preview) {
    if (!state.has_pending || !Array.isArray(preview?.items) || !preview.items.length ||
        !Number.isFinite(preview.total) || !(Date.parse(preview.expires_at) > Date.now())) return null;
  }
  return { text: reply.content, preview };
}

// Only retry failures known to precede dispatch. A lost response, reset or
// abort can mean a successful write, so never repeat those operations.
export async function sendRequest(url, init) {
  try {
    return await fetch(url, init);
  } catch (error) {
    if (init.signal?.aborted || !['EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT', 'ECONNREFUSED'].includes(error.cause?.code)) throw error;
    return fetch(url, init);
  }
}
