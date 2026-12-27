import { createHash, randomBytes } from 'node:crypto';
import { createMCPClient } from '@ai-sdk/mcp';
import { database } from '../../../packages/db/tokens';

export async function callUserTool(userId: string, name: string, args: Record<string, unknown> = {}) {
  const pool = database();
  const token = 'twg_' + randomBytes(32).toString('base64url');
  const hash = createHash('sha256').update(token).digest('hex');
  const result = await pool.query(
    "INSERT INTO account_tokens(token_hash,user_id,expires_at) SELECT $2,user_id,now()+interval '2 minutes' FROM user_profiles WHERE user_id=$1 RETURNING user_id",
    [userId, hash]
  );
  if (!result.rowCount) return { error: 'PROFILE_REQUIRED' };

  const origin = process.env.APP_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? 'https://' + process.env.VERCEL_PROJECT_PRODUCTION_URL : 'http://localhost:3000');
  let client: Awaited<ReturnType<typeof createMCPClient>> | undefined;
  try {
    client = await createMCPClient({ transport: { type: 'http', url: new URL('/mcp', origin).toString(),
      headers: { Authorization: 'Bearer ' + token } } });
    const response = await client.callTool({ name, arguments: args }) as {
      isError?: boolean; structuredContent?: Record<string, unknown>;
    };
    if (response.isError) return { error: String(response.structuredContent?.code ?? 'UNAVAILABLE') };
    return { data: response.structuredContent };
  } finally {
    if (client) await client.close().catch(() => {});
    await pool.query('DELETE FROM account_tokens WHERE token_hash=$1 AND user_id=$2', [hash, userId]).catch(() => {});
  }
}
