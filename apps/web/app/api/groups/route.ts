import { getAuth } from '../../../lib/auth';
import { database, allowRequest } from '../../../../../packages/db/tokens';
import { groupService } from '../../../../../packages/core/src/groups';
import type { Transaction } from '../../../../../packages/core/src/cart';
export const runtime = 'nodejs';
const transaction: Transaction = async (work) => {
    const client = await database().connect();
    try {
        await client.query('BEGIN');
        await client.query("SET LOCAL lock_timeout='5s'");
        const result = await work(async (sql, params) => (await client.query(sql, params)).rows);
        await client.query('COMMIT');
        return result;
    }
    catch (error) {
        await client.query('ROLLBACK');
        throw error;
    }
    finally {
        client.release();
    }
};
async function handle(request: Request, write: boolean) {
    const session = await getAuth().api.getSession({ headers: request.headers });
    if (!session)
        return Response.json({ code: 'UNAUTHORIZED' }, { status: 401 });
    const origin = process.env.APP_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? 'https://' + process.env.VERCEL_PROJECT_PRODUCTION_URL : 'http://localhost:3000');
    if (write && request.headers.get('origin') !== new URL(origin).origin)
        return Response.json({ code: 'FORBIDDEN' }, { status: 403 });
    try {
        if (!await allowRequest(database(), 'groups', session.user.id, 60))
            return Response.json({ code: 'RATE_LIMITED' }, { status: 429 });
        const service = groupService(transaction);
        const token = request.headers.get('x-group-invite');
        const result = write ? await service.act(session.user.id, token, await request.json().catch(() => null)) : await service.view(session.user.id, token);
        return Response.json(result, { headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
    }
    catch (error) {
        const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : 'UNAVAILABLE';
        const known = /^(NOT_FOUND|PROFILE_REQUIRED|VALIDATION|OWNER_REQUIRED|GROUP_CLOSED|GROUP_FULL|GROUP_DIET_CONFLICT|OUT_OF_DELIVERY_AREA|RESTAURANT_CLOSED|CART_RESTAURANT_CONFLICT|ALLERGEN_BLOCKED|DIET_BLOCKED|LIMIT_EXCEEDED|CART_EMPTY|CART_CHANGED|CONFIRMATION_(INVALID|EXPIRED|USED))$/.test(code);
        return Response.json({ code: known ? code : 'UNAVAILABLE' }, { status: code === 'NOT_FOUND' ? 404 : known ? 409 : 503 });
    }
}
export async function GET(request: Request) { return handle(request, false); }
export async function POST(request: Request) { return handle(request, true); }
