import { z } from 'zod';
import { getAuth } from '../../../lib/auth';
import { database, chatDatabase, allowRequest } from '../../../../../packages/db/tokens';
import { runTurn } from '../../../../../packages/agent/src/runner';

export const runtime = 'nodejs';
export const maxDuration = 60;

function appOrigin() {
  return process.env.APP_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? 'https://' + process.env.VERCEL_PROJECT_PRODUCTION_URL : 'http://localhost:3000');
}

export async function GET(request: Request) {
  const session = await getAuth().api.getSession({ headers: request.headers });
  if (!session) return Response.json({ code: 'UNAUTHORIZED' }, { status: 401 });
  const result = await database().query(
    'SELECT messages, pending_preview, pending_confirmation IS NOT NULL AS has_pending FROM chat_state WHERE user_id=$1',
    [session.user.id]
  );
  return Response.json({ messages: result.rows[0]?.messages ?? [], has_pending: result.rows[0]?.has_pending ?? false, pending_preview: result.rows[0]?.pending_preview ?? null },
    { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  const session = await getAuth().api.getSession({ headers: request.headers });
  if (!session) return Response.json({ code: 'UNAUTHORIZED' }, { status: 401 });
  const origin = new URL(appOrigin()).origin;
  if (request.headers.get('origin') !== origin) return Response.json({ code: 'FORBIDDEN' }, { status: 403 });
  if (Number(request.headers.get('content-length')) > 10000) return Response.json({ code: 'VALIDATION' }, { status: 413 });
  const input = z.strictObject({ message: z.string().trim().min(1).max(2000) }).safeParse(await request.json().catch(() => null));
  if (!input.success) return Response.json({ code: 'VALIDATION' }, { status: 400 });
  if (!process.env.GOOGLE_GENERATIVE_AI_API_KEY || !process.env.BETTER_AUTH_SECRET) {
    return Response.json({ code: 'AGENT_UNAVAILABLE' }, { status: 503 });
  }
  const pool = database();
  if (!await allowRequest(pool, 'chat', session.user.id, 30)) return Response.json({ code: 'RATE_LIMITED' }, { status: 429 });
  const encoder = new TextEncoder();
  const secret = process.env.BETTER_AUTH_SECRET;
  let disconnected = false;
  let keepAlive: ReturnType<typeof setInterval> | undefined;
  const stream = new ReadableStream({
    cancel() {
      disconnected = true;
      clearInterval(keepAlive);
    },
    async start(controller) {
      const send = (type: string, data: unknown) => {
        if (!disconnected) controller.enqueue(encoder.encode(JSON.stringify({ type, data }) + '\n'));
      };
      // Flush headers before model work. A heartbeat is never a completed turn.
      send('heartbeat', {});
      keepAlive = setInterval(() => send('heartbeat', {}), 5000);
      try {
        await runTurn(chatDatabase(), session.user.id, input.data.message, origin, secret, send, {
          onTelemetry: (usage) => send('usage', { model: usage.model, tool_calls: usage.toolCalls, input_tokens: usage.inputTokens, output_tokens: usage.outputTokens, model_called: usage.modelCalled, available: usage.usageAvailable, outcome: usage.outcome })
        });
      } catch (error) {
        const code = error instanceof Error && error.message === 'PROFILE_REQUIRED' ? 'PROFILE_REQUIRED' : 'AGENT_UNAVAILABLE';
        send('error', { code, message: code === 'PROFILE_REQUIRED'
          ? 'Save your delivery preferences before ordering.' : 'Genie could not complete that request. Please try again.' });
      } finally {
        clearInterval(keepAlive);
        if (!disconnected) controller.close();
      }
    }
  });
  return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8',
    'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' } });
}
