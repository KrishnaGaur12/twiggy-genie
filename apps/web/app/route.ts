// Temporary service discovery until the chat home page ships.
export function GET() {
  return Response.json({
    name: 'Twiggy Genie',
    transport: 'Streamable HTTP',
    health: '/api/health',
    eval: 'POST /api/eval/token',
    mcp: '/mcp',
    authentication: 'Bearer'
  });
}
