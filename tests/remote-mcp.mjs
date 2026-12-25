import { spawn } from 'node:child_process';
import { once } from 'node:events';

const origin = new URL(process.argv[2] ?? '');
const local = ['127.0.0.1','localhost'].includes(origin.hostname);
if ((origin.protocol !== 'https:' && !(local && origin.protocol === 'http:')) ||
    origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) {
  throw Error('Pass only the HTTPS production origin, with no path, token or query string.');
}

const response = await fetch(new URL('/api/health', origin), {
  redirect: 'error', signal: AbortSignal.timeout(30000)
});
if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) {
  throw Error('Health check failed (' + response.status + '). Check the production origin, public access and database setup.');
}
const info = await response.json();
if (info.status !== 'ok' || info.catalogue?.restaurants !== 120 || info.catalogue?.dishes !== 3000) {
  throw Error('Unexpected server or incomplete catalogue.');
}
console.log('Health OK. Running HTTP-only MCP checks on', origin.origin);

// Do not pass database capabilities to the remote client, even from a developer shell.
const env = { ...process.env, MCP_TEST_URL: origin.origin };
delete env.TEST_DATABASE_URL;
delete env.DATABASE_URL;
delete env.MCP_TEST_SCHEMA;
const child = spawn(process.execPath, ['node_modules/vitest/vitest.mjs','run','tests/mcp.test.ts',
  '--testTimeout=60000','--hookTimeout=30000'], { env, stdio: 'inherit' });
const [code] = await once(child, 'exit');
process.exitCode = code ?? 1;
