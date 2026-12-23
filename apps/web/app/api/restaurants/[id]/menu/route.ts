import { preferences, getMenu } from '../../../../../../../packages/core/src/menu';

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const input = preferences.safeParse(await request.json().catch(() => null));
  if (!input.success) return Response.json({ code: 'VALIDATION' }, { status: 400 });
  const { id } = await context.params;
  const menu = getMenu(id, input.data);
  if (!menu) return Response.json({ code: 'NOT_FOUND' }, { status: 404 });
  return Response.json(menu, { headers: { 'Cache-Control': 'no-store' } });
}
