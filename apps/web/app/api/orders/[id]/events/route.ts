import { z } from 'zod';
import { getAuth } from '../../../../../lib/auth';
import { database } from '../../../../../../../packages/db/tokens';
import { postgresTransaction } from '../../../../../../../packages/db/cart';
import { orderService, OrderError } from '../../../../../../../packages/core/src/orders';

export const runtime = 'nodejs';
export const maxDuration = 60;

const POLL_MS = 2000;
const MAX_STREAM_MS = 45000;

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const session = await getAuth().api.getSession({ headers: request.headers });
  if (!session) return Response.json({ code: 'UNAUTHORIZED' }, { status: 401 });
  const { id } = await context.params;
  if (!z.uuid().safeParse(id).success) return Response.json({ code: 'VALIDATION' }, { status: 400 });

  const service = orderService(postgresTransaction(database()));
  try {
    await service.track(session.user.id, { order_id: id });
  } catch (error) {
    const code = error instanceof OrderError ? error.code : 'UNAVAILABLE';
    return Response.json({ code }, { status: code === 'NOT_FOUND' ? 404 : 503 });
  }

  const encoder = new TextEncoder();
  const startedAt = Date.now();
  let lastKey = '';

  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: string, data: unknown) => {
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      };
      try {
        while (!request.signal.aborted && Date.now() - startedAt < MAX_STREAM_MS) {
          const order = await service.track(session.user.id, { order_id: id });
          const key = `${order.status}:${order.events.length}`;
          if (key !== lastKey) {
            lastKey = key;
            send('order', order);
          }
          if (order.status === 'DELIVERED' || order.status === 'CANCELLED') {
            send('end', { status: order.status });
            break;
          }
          await new Promise<void>(resolve => {
            const timer = setTimeout(resolve, POLL_MS);
            request.signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
          });
        }
      } catch {
        send('error', { code: 'UNAVAILABLE' });
      } finally {
        controller.close();
      }
    }
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-store, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    }
  });
}
