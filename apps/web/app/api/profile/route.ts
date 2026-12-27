import { z } from 'zod';
import { getAuth } from '../../../lib/auth';
import { database } from '../../../../../packages/db/tokens';
import { preferences } from '../../../../../packages/core/src/menu';

const input = preferences.extend({
  address_line: z.string().trim().min(3).max(300),
  budget: z.int32().nonnegative().nullable()
});

export const runtime = 'nodejs';

async function user(request: Request) {
  return (await getAuth().api.getSession({ headers: request.headers }))?.user;
}

export async function GET(request: Request) {
  const account = await user(request);
  if (!account) return Response.json({ code: 'UNAUTHORIZED' }, { status: 401 });
  const { rows } = await database().query(
    'SELECT city, diet, allergens, address_line, default_budget AS budget FROM user_profiles WHERE user_id=$1',
    [account.id]
  );
  return Response.json({ profile: rows[0] ?? null }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function PUT(request: Request) {
  const account = await user(request);
  if (!account) return Response.json({ code: 'UNAUTHORIZED' }, { status: 401 });
  const origin = request.headers.get('origin');
  const allowedOrigin = process.env.APP_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? 'https://' + process.env.VERCEL_PROJECT_PRODUCTION_URL : 'http://localhost:3000');
  if (!origin || origin !== new URL(allowedOrigin).origin) {
    return Response.json({ code: 'FORBIDDEN' }, { status: 403 });
  }
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ code: 'VALIDATION' }, { status: 400 });
  const profile = parsed.data;
  const { rows } = await database().query(
    `INSERT INTO user_profiles(user_id,city,diet,allergens,address_line,default_budget)
     VALUES($1,$2,$3,$4,$5,$6)
     ON CONFLICT(user_id) DO UPDATE SET city=excluded.city,diet=excluded.diet,
       allergens=excluded.allergens,address_line=excluded.address_line,
       default_budget=excluded.default_budget,updated_at=now()
     RETURNING city,diet,allergens,address_line,default_budget AS budget`,
    [account.id, profile.city, profile.diet, profile.allergens, profile.address_line, profile.budget]
  );
  return Response.json({ profile: rows[0] }, { headers: { 'Cache-Control': 'no-store' } });
}
