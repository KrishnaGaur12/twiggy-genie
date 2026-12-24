import { handleMcp, preflight } from '../../../../packages/mcp/http';

export const runtime = 'nodejs';
export const POST = handleMcp;
export const GET = handleMcp;
export const DELETE = handleMcp;
export const OPTIONS = preflight;
