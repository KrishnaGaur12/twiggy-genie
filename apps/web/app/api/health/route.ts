import { database } from '../../../../../packages/db/tokens';
import { places, dishesById } from '../../../../../packages/core/src/catalogue';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const headers = { 'Cache-Control': 'no-store' };
  const catalogue = { restaurants: places.size, dishes: dishesById.size };
  try {
    // Check each migration group without exposing order data or database errors.
    await database().query(
      'SELECT c.version,o.placed_at,t.expires_at,w.hits FROM carts c, orders o, access_tokens t, request_windows w LIMIT 0'
    );
    if (catalogue.restaurants !== 120 || catalogue.dishes !== 3000) throw Error('Incomplete catalogue');
    return Response.json({ status: 'ok', catalogue }, { headers });
  } catch {
    return Response.json({ status: 'unavailable' }, { status: 503, headers });
  }
}
