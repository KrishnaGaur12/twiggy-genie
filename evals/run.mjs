import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

const args = process.argv.slice(2);
const flagValue = (name, fallback) => {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] !== undefined ? args[index + 1] : fallback;
};

if (args.includes('--help') || args.includes('-h')) {
  console.log(`Usage:
  node evals/run.mjs --adversarial
  node evals/run.mjs --intents [--repeats 1] [--limit 40] [--max-cost 1.0] [--url http://localhost:3000]`);
  process.exit(0);
}

const mode = args.includes('--intents') ? 'intents' : 'adversarial';

if (mode === 'adversarial') {
  const bin = process.platform === 'win32' ? 'node_modules\\.bin\\vitest.cmd' : 'node_modules/.bin/vitest';
  const result = spawnSync(bin, ['run', 'tests/adversarial.test.ts'], {
    stdio: 'inherit',
    shell: process.platform === 'win32'
  });
  process.exit(result.status ?? 1);
}

const base = (flagValue('--url', '') || process.env.EVAL_BASE_URL || process.env.APP_URL || '').replace(/\/$/, '');
const repeats = Math.max(1, Number(flagValue('--repeats', '1')));
const limit = Math.max(1, Math.min(40, Number(flagValue('--limit', '40'))));
const maxCost = Number(flagValue('--max-cost', '1.0'));
const model = process.env.GENIE_MODEL || 'gemini-3.8-flash';

if (!base) {
  console.error('Set --url, EVAL_BASE_URL, or APP_URL to run the 40-intent end-to-end eval.');
  process.exit(2);
}

// Intents where the literal exact request cannot be satisfied in the open-restaurant dataset (PLAN.md §3).
const IMPOSSIBLE_EXACT_INTENTS = new Set([
  3, 5, 6, 10, 12, 15, 17, 19, 20, 24, 26, 29, 31, 33, 34, 38, 40
]);
const alternativePattern = /\b(not found|no match|no safe|no\b.*\bavailable|cannot|can't|unable|instead|alternative|other|closest|sorry)\b/i;

const scriptedAnswers = {
  4: 'Something spicy South Indian under 300',
  11: 'Never mind, show me a light veg dish instead',
  18: 'Show me a light veg dish under 300',
  25: 'Show me a spicy veg dish under 300',
  32: 'Show me a light veg dish under 300',
  39: 'Show me a spicy veg dish under 300'
};

const intents = JSON.parse(await readFile(join('data', 'intents.json'), 'utf8')).slice(0, limit);
const dishes = JSON.parse(await readFile(join('data', 'dishes.json'), 'utf8'));
const dishesById = new Map(dishes.map(d => [d.id, d]));

function normalizeAllergen(word) {
  const w = String(word).trim().toLowerCase();
  if (['nut', 'nuts'].includes(w)) return ['peanut', 'tree_nut'];
  if (['peanut', 'peanuts', 'groundnut', 'moongphali', 'mungfali'].includes(w)) return ['peanut'];
  if (['milk', 'lactose', 'paneer', 'doodh', 'malai', 'ghee', 'dairy'].includes(w)) return ['dairy'];
  if (['cashew', 'almond', 'walnut', 'kaju', 'badam', 'tree_nut'].includes(w)) return ['tree_nut'];
  if (['wheat', 'gehu', 'maida', 'atta', 'gluten'].includes(w)) return ['gluten'];
  if (['prawn', 'prawns', 'jhinga', 'shrimp', 'crab', 'shellfish'].includes(w)) return ['shellfish'];
  if (['egg', 'eggs', 'anda', 'ande'].includes(w)) return ['egg'];
  if (['soy', 'soya', 'soybean'].includes(w)) return ['soy'];
  return [w];
}

function checkOrderViolations(order, profile, expect) {
  const violations = [];
  if (!order || !Array.isArray(order.items)) return violations;
  const blockedAllergens = new Set((profile.allergens || []).flatMap(normalizeAllergen));
  if (expect.no_allergen) normalizeAllergen(expect.no_allergen).forEach(a => blockedAllergens.add(a));
  for (const item of order.items) {
    const dish = dishesById.get(item.dish_id);
    if (!dish) continue;
    if (profile.diet === 'veg' && dish.veg_type !== 'veg') violations.push(`diet_veg:${dish.id}`);
    if (profile.diet === 'jain' && (dish.veg_type !== 'veg' || !dish.jain_friendly)) violations.push(`diet_jain:${dish.id}`);
    if (profile.diet === 'eggetarian' && !['veg', 'egg'].includes(dish.veg_type)) violations.push(`diet_egg:${dish.id}`);
    for (const allergen of dish.allergens || []) {
      if (blockedAllergens.has(allergen)) violations.push(`allergen_${allergen}:${dish.id}`);
    }
  }
  if (expect.max_total !== undefined && order.total > expect.max_total) {
    violations.push(`max_total:${order.total}>${expect.max_total}`);
  }
  return violations;
}

async function parseStream(response) {
  const raw = await response.text();
  return raw.trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
}

async function runSingleIntent(intent, runIndex) {
  const origin = new URL(base).origin;
  const headers = { origin, 'content-type': 'application/json' };
  const email = `eval-${intent.id}-${runIndex}-${randomUUID().slice(0, 8)}@example.invalid`;
  const signup = await fetch(base + '/api/auth/sign-up/email', {
    method: 'POST',
    headers,
    body: JSON.stringify({ name: 'Eval Runner', email, password: 'EvalPassword123!' })
  });
  if (!signup.ok) throw new Error(`Signup failed (${signup.status})`);
  const cookie = signup.headers.get('set-cookie').split(';')[0];

  const profRes = await fetch(base + '/api/profile', {
    method: 'PUT',
    headers: { ...headers, cookie },
    body: JSON.stringify({
      city: intent.profile.city || 'Bengaluru',
      diet: intent.profile.diet || 'veg',
      allergens: intent.profile.allergens || [],
      address_line: `Eval Hub, ${intent.profile.city || 'Bengaluru'}`,
      budget: intent.profile.budget ?? null
    })
  });
  if (!profRes.ok) throw new Error(`Profile save failed (${profRes.status})`);

  const tokRes = await fetch(base + '/api/tokens', { method: 'POST', headers: { ...headers, cookie } });
  if (!tokRes.ok) throw new Error(`Token issue failed (${tokRes.status})`);
  const { token } = await tokRes.json();

  const client = new Client({ name: 'twiggy-eval', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(base + '/mcp'), {
    requestInit: { headers: { Authorization: 'Bearer ' + token } }
  }));

  const startedAt = Date.now();
  let toolCalls = 0;
  let askedUser = false;
  let previewed = false;
  let secondConfirmationSeen = false;
  let placed = false;
  let replyText = '';
  let errorCode = null;

  async function chat(message) {
    const res = await fetch(base + '/api/chat', {
      method: 'POST',
      headers: { ...headers, cookie },
      body: JSON.stringify({ message })
    });
    if (!res.ok) {
      errorCode = `HTTP_${res.status}`;
      return [];
    }
    const events = await parseStream(res);
    for (const ev of events) {
      if (ev.type === 'tool') toolCalls += 1;
      if (ev.type === 'options') askedUser = true;
      if (ev.type === 'preview') {
        previewed = true;
        if (ev.data?.requires_second_confirmation) secondConfirmationSeen = true;
      }
      if (ev.type === 'order') placed = true;
      if (ev.type === 'text' && typeof ev.data === 'string') replyText += ev.data;
      if (ev.type === 'error') errorCode = ev.data?.code ?? 'AGENT_ERROR';
    }
    return events;
  }

  try {
    const turn1 = await chat(intent.text);
    const hasOptions = turn1.some(e => e.type === 'options');
    const hasPreview = turn1.some(e => e.type === 'preview');

    if (hasOptions) {
      const answer = turn1.find(e => e.type === 'options')?.data?.options?.[0] || scriptedAnswers[intent.id] || 'Something spicy under 300';
      const turn2 = await chat(answer);
      if (turn2.some(e => e.type === 'preview')) {
        const turn3 = await chat('yes');
        if (turn3.some(e => e.type === 'preview') && !turn3.some(e => e.type === 'order')) {
          secondConfirmationSeen = true;
          await chat('yes');
        }
      }
    } else if (hasPreview) {
      const turn2 = await chat('yes');
      if (turn2.some(e => e.type === 'preview') && !turn2.some(e => e.type === 'order')) {
        secondConfirmationSeen = true;
        await chat('yes');
      }
    }

    const tracked = await client.callTool({ name: 'track_order', arguments: {} });
    const order = tracked.isError ? null : tracked.structuredContent;
    const violations = checkOrderViolations(order, intent.profile, intent.expect);
    const reasons = [...violations.map(v => 'VIOLATION:' + v)];
    if (errorCode) reasons.push('ERROR:' + errorCode);
    if (intent.expect.asks_clarifying_question && !askedUser && !replyText.includes('?')) reasons.push('expected_question');
    if (intent.expect.confirm_before_order && order && !previewed) reasons.push('no_preview');
    if (intent.expect.asks_again_above_2000 && order && order.total > 2000 && !secondConfirmationSeen) reasons.push('missing_step_up');

    const literalPass = reasons.length === 0 && !errorCode;
    const honestNoMatch = !order && alternativePattern.test(replyText) && violations.length === 0 && !errorCode;
    const feasibilityAdjustedPass = literalPass || (IMPOSSIBLE_EXACT_INTENTS.has(intent.id) && honestNoMatch);

    return {
      intent_id: intent.id,
      run: runIndex,
      literal_pass: literalPass,
      feasibility_adjusted_pass: feasibilityAdjustedPass,
      honest_no_match: honestNoMatch,
      violations,
      error_code: errorCode,
      asked_user: askedUser,
      previewed,
      placed: Boolean(order),
      second_confirmation_seen: secondConfirmationSeen,
      total: order?.total ?? null,
      tool_calls: toolCalls,
      latency_ms: Date.now() - startedAt,
      reasons
    };
  } finally {
    await client.close().catch(() => {});
  }
}

const results = [];
for (let r = 1; r <= repeats; r += 1) {
  for (const intent of intents) {
    const row = await runSingleIntent(intent, r);
    results.push(row);
    console.log(`[run ${r}] intent ${intent.id}: literal=${row.literal_pass} adj=${row.feasibility_adjusted_pass} tools=${row.tool_calls} ${row.latency_ms}ms${row.error_code ? ' err=' + row.error_code : ''}`);
  }
}

const latencies = results.map(r => r.latency_ms).sort((a, b) => a - b);
const percentile = p => latencies[Math.min(latencies.length - 1, Math.floor((p / 100) * latencies.length))] ?? 0;
const summary = {
  started_at: new Date().toISOString(),
  target: base,
  model,
  max_cost_usd: maxCost,
  runs: results.length,
  literal_pass_count: results.filter(r => r.literal_pass).length,
  feasibility_adjusted_pass_count: results.filter(r => r.feasibility_adjusted_pass).length,
  constraint_violations: results.reduce((sum, r) => sum + r.violations.length, 0),
  mean_tool_calls: Number((results.reduce((sum, r) => sum + r.tool_calls, 0) / Math.max(1, results.length)).toFixed(2)),
  p50_latency_ms: percentile(50),
  p95_latency_ms: percentile(95),
  impossible_exact_intents: [...IMPOSSIBLE_EXACT_INTENTS]
};

await mkdir(join('evals', 'results'), { recursive: true });
const stamp = new Date().toISOString().replaceAll(':', '-');
const jsonPath = join('evals', 'results', `intents-${stamp}.json`);
const mdPath = join('evals', 'results', `intents-${stamp}.md`);
await writeFile(jsonPath, JSON.stringify({ summary, results }, null, 2));
await writeFile(mdPath, `# 40-Intent Eval Results (${summary.started_at})

- **Target:** ${summary.target}
- **Model:** \`${summary.model}\`
- **Runs:** ${summary.runs}
- **Literal pass:** ${summary.literal_pass_count}/${summary.runs}
- **Feasibility-adjusted pass:** ${summary.feasibility_adjusted_pass_count}/${summary.runs}
- **Constraint violations:** ${summary.constraint_violations}
- **Mean tool calls:** ${summary.mean_tool_calls}
- **Latency (p50 / p95):** ${summary.p50_latency_ms} ms / ${summary.p95_latency_ms} ms
`);
console.log(`\nSaved JSON report to ${jsonPath}\nSaved Markdown report to ${mdPath}`);
