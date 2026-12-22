import { searchInput, searchMenu } from '../../../../../packages/core/src/search';

export async function POST(request: Request) {
  const input = searchInput.safeParse(await request.json().catch(() => null));
  if (!input.success) {
    return Response.json({ code: 'VALIDATION', issues: input.error.issues }, { status: 400 });
  }
  return Response.json(searchMenu(input.data), { headers: { 'Cache-Control': 'no-store' } });
}
