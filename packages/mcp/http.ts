import { createMcpHandler } from '@modelcontextprotocol/server';
import { isIP } from 'node:net';
import { allowRequest, authenticate, database, evalInput, issueToken } from '../db/tokens';
import { createServer } from './server';

function originAllowed(request: Request) {
  const origin = request.headers.get('origin');
  const production = process.env.VERCEL_ENV === 'production' && process.env.VERCEL_PROJECT_PRODUCTION_URL;
  const app = process.env.APP_URL || (production ? 'https://' + production : 'http://localhost:3000');
  const configured = new URL(app);
  const permitted = [configured.origin, ...(process.env.MCP_ALLOWED_ORIGINS ?? '').split(',').map(s => s.trim()).filter(Boolean)];
  return request.headers.get('host') === configured.host && (!origin || permitted.includes(origin));
}

function respond(request: Request, response: Response) {
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', 'no-store');
  headers.append('Vary', 'Origin');
  const origin = request.headers.get('origin');
  if (origin && originAllowed(request)) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    headers.set('Access-Control-Allow-Headers',
      'Authorization, Content-Type, Accept, MCP-Protocol-Version, MCP-Session-Id, MCP-Method, MCP-Name, Last-Event-ID');
    headers.set('Access-Control-Expose-Headers', 'MCP-Protocol-Version, MCP-Session-Id, WWW-Authenticate, Retry-After');
  }
  return new Response(response.body, { status: response.status, headers });
}

function error(status: number, code: string) {
  const headers = new Headers({ 'Cache-Control': 'no-store' });
  if (status === 401) headers.set('WWW-Authenticate', 'Bearer realm="Twiggy Genie"');
  if (status === 429) headers.set('Retry-After', '60');
  return Response.json({ code }, { status, headers });
}

function clientIp(request: Request) {
  // Only trust an address supplied by the deployment proxy. Direct local requests share a bucket.
  if (!process.env.VERCEL && process.env.TRUST_PROXY !== '1') return 'local';
  const value = request.headers.get('x-forwarded-for')?.split(',').at(-1)?.trim();
  return value && isIP(value) ? value : 'unknown';
}

export function preflight(request: Request) {
  return originAllowed(request) ? respond(request, new Response(null, { status: 204 })) : error(403, 'FORBIDDEN');
}

export async function handleToken(request: Request) {
  try {
    const pool = database();
    if (!await allowRequest(pool, 'eval', clientIp(request), 60)) return error(429, 'RATE_LIMITED');
    if (!originAllowed(request)) return error(403, 'FORBIDDEN');
    if (Number(request.headers.get('content-length')) > 16384) return error(413, 'TOO_LARGE');
    const input = evalInput.safeParse(await request.json().catch(() => null));
    if (!input.success) return error(400, 'VALIDATION');
    return Response.json(await issueToken(pool, input.data), { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return error(503, 'UNAVAILABLE');
  }
}

export async function handleMcp(request: Request) {
  const fail = (status: number, code: string) => respond(request, error(status, code));
  try {
    const pool = database();
    if (!await allowRequest(pool, 'mcp', clientIp(request), 600)) return fail(429, 'RATE_LIMITED');
    if (!originAllowed(request)) return error(403, 'FORBIDDEN');
    if (Number(request.headers.get('content-length')) > 262144) return fail(413, 'TOO_LARGE');
    const identity = await authenticate(pool, request.headers.get('authorization'));
    if (!identity) return fail(401, 'UNAUTHORIZED');
    if (!await allowRequest(pool, 'user', identity.userId, 180)) return fail(429, 'RATE_LIMITED');
    const handler = createMcpHandler(() => createServer(pool, identity), { legacy: 'stateless' });
    const response = await handler.fetch(request, {
      authInfo: { token: '', clientId: identity.userId, scopes: ['orders'], expiresAt: identity.expiresAt }
    });
    return respond(request, response);
  } catch {
    return fail(503, 'UNAVAILABLE');
  }
}
