import { createHash, randomBytes } from 'node:crypto';
import { getAuth } from '../../../lib/auth';
import { database } from '../../../../../packages/db/tokens';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  const session = await getAuth().api.getSession({ headers: request.headers });
  if (!session) return Response.json({ code: 'UNAUTHORIZED' }, { status: 401 });

  const origin = process.env.APP_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? 'https://' + process.env.VERCEL_PROJECT_PRODUCTION_URL : 'http://localhost:3000');
  if (request.headers.get('origin') !== new URL(origin).origin) {
    return Response.json({ code: 'FORBIDDEN' }, { status: 403 });
  }

  const token = 'twg_' + randomBytes(32).toString('base64url');
  const hash = createHash('sha256').update(token).digest('hex');
  const result = await database().query(
    "INSERT INTO account_tokens(token_hash,user_id,expires_at) SELECT $2,user_id,now()+interval '7 days' FROM user_profiles WHERE user_id=$1 RETURNING expires_at",
    [session.user.id, hash]
  );

  if (!result.rowCount) return Response.json({ code: 'PROFILE_REQUIRED' }, { status: 409 });
  return Response.json({ token, expires_at: result.rows[0].expires_at.toISOString() },
    { headers: { 'Cache-Control': 'no-store' } });
}
