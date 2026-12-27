import { z } from 'zod';
import { getAuth } from '../../../lib/auth';
import { callUserTool } from '../../../lib/user-mcp';

export const runtime = 'nodejs';

function appOrigin() {
  return process.env.APP_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? 'https://' + process.env.VERCEL_PROJECT_PRODUCTION_URL : 'http://localhost:3000');
}

export async function GET(request: Request) {
  const session = await getAuth().api.getSession({ headers: request.headers });
  if (!session) return Response.json({ code: 'UNAUTHORIZED' }, { status: 401 });
  const params = new URL(request.url).searchParams;
  if (params.get('history') === '1') {
    try {
      const result = await callUserTool(session.user.id, 'get_order_history', { limit: 10 });
      if (result.error) return Response.json({ code: result.error }, { status: result.error === 'PROFILE_REQUIRED' ? 409 : 400 });
      return Response.json(result.data, { headers: { 'Cache-Control': 'no-store' } });
    } catch {
      return Response.json({ code: 'UNAVAILABLE' }, { status: 503 });
    }
  }
  const orderId = params.get('order_id');
  if (orderId && !z.uuid().safeParse(orderId).success) return Response.json({ code: 'VALIDATION' }, { status: 400 });
  try {
    const result = await callUserTool(session.user.id, 'track_order', orderId ? { order_id: orderId } : {});
    if (result.error) return Response.json({ code: result.error }, { status: result.error === 'NOT_FOUND' ? 404 : 400 });
    return Response.json(result.data, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return Response.json({ code: 'UNAVAILABLE' }, { status: 503 });
  }
}

export async function POST(request: Request) {
  const session = await getAuth().api.getSession({ headers: request.headers });
  if (!session) return Response.json({ code: 'UNAUTHORIZED' }, { status: 401 });
  if (request.headers.get('origin') !== new URL(appOrigin()).origin) {
    return Response.json({ code: 'FORBIDDEN' }, { status: 403 });
  }
  const body = z.strictObject({
    action: z.literal('cancel'),
    order_id: z.uuid()
  }).safeParse(await request.json().catch(() => null));
  if (!body.success) return Response.json({ code: 'VALIDATION' }, { status: 400 });
  try {
    const result = await callUserTool(session.user.id, 'cancel_order', { order_id: body.data.order_id });
    if (result.error) {
      const status = result.error === 'NOT_FOUND' ? 404 : result.error === 'NOT_CANCELLABLE' ? 409 : 400;
      return Response.json({ code: result.error }, { status });
    }
    return Response.json(result.data, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return Response.json({ code: 'UNAVAILABLE' }, { status: 503 });
  }
}
