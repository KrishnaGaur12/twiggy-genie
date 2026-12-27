import { getAuth } from '../../../lib/auth';
import { callUserTool } from '../../../lib/user-mcp';

export const runtime = 'nodejs';
export async function GET(request: Request) {
  const session = await getAuth().api.getSession({ headers: request.headers });
  if (!session) return Response.json({ code: 'UNAUTHORIZED' }, { status: 401 });
  try {
    const result = await callUserTool(session.user.id, 'view_cart');
    if (result.error) return Response.json({ code: result.error }, { status: result.error === 'PROFILE_REQUIRED' ? 409 : 400 });
    return Response.json(result.data, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return Response.json({ code: 'UNAVAILABLE' }, { status: 503 });
  }
}
