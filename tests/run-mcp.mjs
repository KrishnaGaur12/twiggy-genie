import { randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { Client } from 'pg';

// Run against a loopback production build with a fresh schema for each run.
// A separate connection string prevents accidental use of the application database.
if (!process.env.TEST_DATABASE_URL) throw Error('Set TEST_DATABASE_URL to a disposable PostgreSQL database.');
const schema = 'mcp_' + randomUUID().replaceAll('-', '');
const url = new URL(process.env.TEST_DATABASE_URL);
const admin = new Client({ connectionString: url.href });
url.searchParams.set('options', '-c search_path=' + schema);
const portProbe = createServer();
portProbe.listen(0, '127.0.0.1');
await once(portProbe, 'listening');
const { port } = portProbe.address();
await new Promise(resolve => portProbe.close(resolve));
const origin = 'http://127.0.0.1:' + port;
const env = { ...process.env, DATABASE_URL: url.href, TEST_DATABASE_URL: url.href,
  APP_URL: origin, MCP_TEST_URL: origin, MCP_TEST_SCHEMA: schema, SIM_SPEED: '1', TRUST_PROXY: '0' };

async function run(args) {
  const task = spawn(process.execPath, args, { stdio: 'inherit', env });
  const [exit] = await once(task, 'exit');
  if (exit !== 0) throw Error('Command failed: ' + args.join(' '));
}

await admin.connect();
let server;
try {
  await admin.query('CREATE SCHEMA ' + schema);
  await run(['packages/db/migrate.mjs']);
  server = spawn(process.execPath, ['node_modules/next/dist/bin/next','start','apps/web','-H','127.0.0.1','-p',String(port)],
    { stdio: 'inherit', env });
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) throw Error('Next.js exited before the contract run');
    const response = await fetch(origin + '/mcp', { signal: AbortSignal.timeout(2000) }).catch(() => null);
    if (response?.status === 401) break;
    if (i === 99) throw Error('MCP did not become ready. Run pnpm build and check PostgreSQL.');
    await delay(150);
  }
  await run(['node_modules/vitest/vitest.mjs','run','tests/mcp.test.ts']);
} finally {
  if (server && server.exitCode === null) {
    const stopped = once(server, 'exit');
    server.kill();
    await stopped;
  }
  await admin.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
  await admin.end();
}
