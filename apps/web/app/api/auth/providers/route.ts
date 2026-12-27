export const runtime = 'nodejs';

export async function GET() {
  const google = Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
  return Response.json({ google }, { headers: { 'Cache-Control': 'no-store' } });
}
