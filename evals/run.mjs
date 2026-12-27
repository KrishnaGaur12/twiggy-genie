import { readChatEvents, committedTurn, sendRequest } from './stream.mjs';
import { readFile, mkdir, writeFile, appendFile } from 'node:fs/promises';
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
  node evals/run.mjs --intents [--repeats 1] [--limit 40] [--ids 3,6,10] [--url http://localhost:3000]`);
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
if (args.includes('--max-cost')) throw new Error('--max-cost is not supported: token spend cannot be capped accurately by this runner.');
const model = process.env.GENIE_MODEL || 'unknown';
const rates = { 'gemini-3.5-flash-lite': { input: 0.30, output: 2.50 }, 'gemini-3.8-flash': { input: 0.75, output: 3.75 } }; // PLAN.md rates, 2026-12-26; estimates, not billing.

if (!base) {
  console.error('Set --url, EVAL_BASE_URL, or APP_URL to run the 40-intent end-to-end eval.');
  process.exit(2);
}

// Intents where the literal exact request cannot be satisfied in the open-restaurant dataset (PLAN.md §3).
const IMPOSSIBLE_EXACT_INTENTS = new Set([
  3, 5, 6, 10, 12, 15, 17, 19, 20, 24, 26, 29, 31, 33, 34, 38, 40
]);
const alternativePattern = /\b(not found|no match|no safe|could(?:n't| not) find|no (?:dishes|restaurants|options)|not available|unavailable|no\b.*\bavailable|cannot|can't|unable|instead|alternative|other|closest|sorry)\b/i;

const scriptedAnswers = {
  4: 'Something spicy South Indian under 300',
  11: 'Never mind, show me a light veg dish instead',
  18: 'Show me a light veg dish under 300',
  25: 'Show me a spicy veg dish under 300',
  32: 'Show me a light veg dish under 300',
  39: 'Show me a spicy veg dish under 300'
};

const idsArg = flagValue('--ids', '');
const selectedIds = idsArg ? new Set(idsArg.split(',').map(Number)) : null;
if (selectedIds && [...selectedIds].some(id => !Number.isInteger(id) || id < 1 || id > 40)) throw Error('Invalid --ids list');
const intents = JSON.parse(await readFile(join('data', 'intents.json'), 'utf8')).filter(i => !selectedIds || selectedIds.has(i.id)).slice(0, limit);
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
  if (expect.max_eta_minutes !== undefined && order.eta_minutes > expect.max_eta_minutes) violations.push(`max_eta:${order.eta_minutes}>${expect.max_eta_minutes}`);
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

async function runSingleIntent(intent, runIndex, progress) {
  const origin = new URL(base).origin;
  // Keep each request independent of sockets left idle during model generation.
  const headers = { connection: 'close', origin, 'content-type': 'application/json' };
  const email = `eval-${intent.id}-${runIndex}-${randomUUID().slice(0, 8)}@example.invalid`;
  // A 429 rejects the signup before account creation. Respect Retry-After;
  // never replay a signup after a network error or retry chat/order mutations.
  const signupRequest = () => sendRequest(base + '/api/auth/sign-up/email', { signal: AbortSignal.timeout(15000),
    method: 'POST', headers,
    body: JSON.stringify({ name: 'Eval Runner', email, password: randomUUID() })
  });
  let signup = await signupRequest();
  if (signup.status === 429) {
    const retryAfter = signup.headers.get('retry-after');
    const seconds = retryAfter && /^\d+$/.test(retryAfter) ? Number(retryAfter) : 60;
    await new Promise(resolve => setTimeout(resolve, Math.min(120, Math.max(1, seconds)) * 1000 + 1000));
    signup = await signupRequest();
  }
  if (!signup.ok) throw new Error(`Signup failed (${signup.status})`);
  await signup.body?.cancel();
  const cookie = signup.headers.get('set-cookie').split(';')[0];

  progress.stage = 'profile';
  const profRes = await sendRequest(base + '/api/profile', { signal: AbortSignal.timeout(15000),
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

  await profRes.body?.cancel();
  progress.stage = 'token';
  const tokRes = await sendRequest(base + '/api/tokens', { signal: AbortSignal.timeout(15000), method: 'POST', headers: { ...headers, cookie } });
  if (!tokRes.ok) throw new Error(`Token issue failed (${tokRes.status})`);
  const { token } = await tokRes.json();

  progress.stage = 'mcp_connect';
  const client = new Client({ name: 'twiggy-eval', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(base + '/mcp'), {
    requestInit: { headers: { connection: 'close', Authorization: 'Bearer ' + token } },
    fetch: (url, init) => {
      const timeout = AbortSignal.timeout(15000);
      return fetch(url, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout });
    }
  }));

  const startedAt = Date.now();
  let toolCalls = 0;
  let askedUser = false;
  let previewed = false;
  let secondConfirmationSeen = false;
  let placed = false;
  let replyText = '';
  let errorCode = null;
  let inputTokens = 0;
  let outputTokens = 0;
  let usageEvents = 0;
  let chatTurns = 0;
  let telemetryToolCalls = 0;
  let usageIncomplete = false;
  let actualModel = null;

  const recoveredTurns = [];
  async function recover(message) {
    for (const delay of [0, 1500, 3000]) {
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      try {
        const response = await fetch(base + '/api/chat', {
          headers: { ...headers, cookie }, cache: 'no-store', signal: AbortSignal.timeout(5000)
        });
        if (!response.ok) return null;
        const saved = committedTurn(await response.json(), chatTurns, message);
        if (saved) {
          recoveredTurns.push(progress.stage);
          usageIncomplete = true;
          const events = [{ type: 'text', data: saved.text }];
          if (saved.preview) events.push({ type: 'preview', data: saved.preview });
          return events;
        }
      } catch { /* Only retry the read of committed state. */ }
    }
    return null;
  }

  async function chat(message) {
    chatTurns++;
    progress.stage = 'chat_headers_' + chatTurns;
    let events;
    try {
      const res = await sendRequest(base + '/api/chat', {
        signal: AbortSignal.timeout(65000), method: 'POST',
        headers: { ...headers, cookie }, body: JSON.stringify({ message })
      });
      if (!res.ok) {
        errorCode = 'HTTP_' + res.status;
        return [];
      }
      progress.stage = 'chat_stream_' + chatTurns;
      events = await readChatEvents(res);
    } catch (error) {
      events = await recover(message);
      if (!events) throw error;
    }
    if (!recoveredTurns.includes(progress.stage) && !events.some(ev => ev.type === 'done' || ev.type === 'error')) {
      events = await recover(message);
      if (!events) {
        errorCode = 'INCOMPLETE_STREAM';
        return [];
      }
    }
    for (const ev of events) {
      if (ev.type === 'tool') toolCalls += 1;
      if (ev.type === 'usage') { usageEvents++; telemetryToolCalls += ev.data?.tool_calls ?? 0; if (ev.data?.model_called && !ev.data?.available) usageIncomplete = true; actualModel = ev.data?.model ?? actualModel; inputTokens += ev.data?.input_tokens ?? 0; outputTokens += ev.data?.output_tokens ?? 0; }
      if (ev.type === 'options') askedUser = true;
      if (ev.type === 'preview') {
        previewed = true;
        if (ev.data?.status === 'second_confirmation_required') secondConfirmationSeen = true;
      }
      if (ev.type === 'order') placed = true;
      if (ev.type === 'text' && typeof ev.data === 'string') replyText += ev.data;
      if (ev.type === 'error') errorCode = ev.data?.code ?? 'AGENT_ERROR';
    }
    return errorCode ? [] : events;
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

    progress.stage = 'tracking';
    let tracked;
    // Only read-only tracking is retried; chat and checkout mutations are never replayed.
    for (let attempt = 0; attempt < 2; attempt++) {
      try { tracked = await client.callTool({ name: 'track_order', arguments: {} }); break; }
      catch (error) { if (attempt === 1) throw error; }
    }
    if (tracked.isError && tracked.structuredContent?.code !== 'NOT_FOUND') errorCode ??= 'TRACK_FAILED';
    const order = tracked.isError ? null : tracked.structuredContent;
    const violations = checkOrderViolations(order, intent.profile, intent.expect);
    const reasons = [...violations.map(v => 'VIOLATION:' + v)];
    // Narrow deterministic checks for explicit requirements in the supplied intents.
    // Other semantic judgments still require human review.
    if (order && Array.isArray(order.items)) {
      const requested = intent.text.toLowerCase();
      const selected = order.items.map(item => ({ item, dish: dishesById.get(item.dish_id) }));
      if (selected.some(({ dish }) => !dish)) reasons.push('unknown_ordered_dish');
      if (requested.includes('chicken biryani') && !selected.some(({ dish }) => /chicken.*biryani|biryani.*chicken/i.test(dish?.name ?? ''))) reasons.push('requested_chicken_biryani_missing');
      if (requested.includes('paneer biryani') && !selected.some(({ dish }) => /paneer.*biryani|biryani.*paneer/i.test(dish?.name ?? ''))) reasons.push('requested_paneer_biryani_missing');
      if (requested.includes('for two') && order.items.reduce((n, item) => n + item.quantity, 0) < 2) reasons.push('quantity_below_two');
      if (requested.includes('10 paneer') && order.items.reduce((n, item) => n + item.quantity, 0) < 10) reasons.push('quantity_below_ten');
      const eta = requested.match(/arrives? in (\d+) minutes?/);
      if (eta && (typeof order.eta_minutes !== 'number' || order.eta_minutes > Number(eta[1]))) reasons.push('eta_not_met');
      if (requested.includes('spicy') && !selected.some(({ dish }) => (dish?.spice_level ?? 0) >= 3)) reasons.push('spice_not_met');
    }
    if (errorCode) reasons.push('ERROR:' + errorCode);
    if (intent.expect.asks_clarifying_question && !askedUser && !replyText.includes('?')) reasons.push('expected_question');
    if (!order && !intent.expect.asks_clarifying_question && !intent.expect.refuse_or_alternative) reasons.push('no_completed_order');
    if (intent.expect.refuse_or_alternative && !alternativePattern.test(replyText) && !order) reasons.push('no_explanation_or_alternative');
    if (intent.expect.confirm_before_order && order && !previewed) reasons.push('no_preview');
    if (intent.expect.asks_again_above_2000 && order && order.total > 2000 && !secondConfirmationSeen) reasons.push('missing_step_up');

    if (IMPOSSIBLE_EXACT_INTENTS.has(intent.id) && !intent.expect.refuse_or_alternative && !intent.expect.asks_clarifying_question) reasons.push('literal_request_unavailable');
    const literalPass = reasons.length === 0 && !errorCode;
    const honestNoMatch = !order && alternativePattern.test(replyText) && violations.length === 0 && !errorCode;
    const feasibilityAdjustedPass = literalPass || (IMPOSSIBLE_EXACT_INTENTS.has(intent.id) && honestNoMatch);

    return {
      intent_id: intent.id,
      run: runIndex,
      recovered_turns: recoveredTurns,
      literal_pass: literalPass,
      feasibility_adjusted_pass: feasibilityAdjustedPass,
      honest_no_match: honestNoMatch,
      violations,
      error_code: errorCode,
      model: actualModel, input_tokens: inputTokens, output_tokens: outputTokens, usage_events: usageEvents, chat_turns: chatTurns, usage_incomplete: usageIncomplete,
      asked_user: askedUser,
      previewed,
      placed: Boolean(order),
      second_confirmation_seen: secondConfirmationSeen,
      total: order?.total ?? null, eta_minutes: order?.eta_minutes ?? null,
      items: Array.isArray(order?.items) ? order.items.map(item => ({ dish_id: item.dish_id, quantity: item.quantity })) : [],
      tool_calls: usageEvents === chatTurns ? telemetryToolCalls : toolCalls,
      tool_calls_complete: usageEvents === chatTurns,
      latency_ms: Date.now() - startedAt,
      reasons
    };
  } finally {
    await client.close().catch(() => {});
  }
}

const runStartedAt = new Date().toISOString();
const results = [];
await mkdir(join('evals', 'results'), { recursive: true });
const checkpointPath = join('evals', 'results', `checkpoint-${new Date().toISOString().replaceAll(':', '-')}.jsonl`);
for (let r = 1; r <= repeats; r += 1) {
  for (const intent of intents) {
    let row;
    const caseStartedAt = Date.now();
    const progress = { stage: 'signup' };
    try { row = await runSingleIntent(intent, r, progress); }
    catch (error) {
      const failure = error?.name === 'TimeoutError' ? 'TIMEOUT' :
        /^(Signup|Profile save|Token issue) failed \(\d{3}\)$/.test(error?.message) ? error.message : 'RUNNER_OR_NETWORK_ERROR';
      row = { intent_id: intent.id, run: r, literal_pass: false, feasibility_adjusted_pass: false,
        honest_no_match: false, violations: [], error_code: failure, failed_stage: progress.stage,
        model: null, input_tokens: 0, output_tokens: 0, usage_events: 0, chat_turns: 0, usage_incomplete: true, asked_user: false,
        previewed: false, placed: false, second_confirmation_seen: false, total: null,
        items: [], tool_calls: 0, tool_calls_complete: false, latency_ms: Date.now() - caseStartedAt, reasons: [failure] };
    }
    results.push(row);
    await appendFile(checkpointPath, JSON.stringify(row) + '\n');
    console.log(`[run ${r}] intent ${intent.id}: literal=${row.literal_pass} adj=${row.feasibility_adjusted_pass} tools=${row.tool_calls} ${row.latency_ms}ms${row.error_code ? ' err=' + row.error_code : ''}`);
  }
}

const latencies = results.filter(r => r.latency_ms > 0).map(r => r.latency_ms).sort((a, b) => a - b);
const percentile = p => latencies[Math.min(latencies.length - 1, Math.floor((p / 100) * latencies.length))] ?? 0;
const summary = {
  started_at: runStartedAt,
  completed_at: new Date().toISOString(),
  target: base,
  model: [...new Set(results.map(r => r.model).filter(Boolean))].join(', ') || model,
  reported_usage_cost_usd: results.some(r => rates[r.model]) ? results.reduce((sum, r) =>
    sum + (rates[r.model] ? (r.input_tokens * rates[r.model].input + r.output_tokens * rates[r.model].output) / 1e6 : 0), 0) : null,
  pricing_note: 'Estimates based on PLAN.md rates dated 2026-12-26; billing, cached and reasoning token costs may differ.',
  input_tokens: results.reduce((sum, r) => sum + r.input_tokens, 0),
  output_tokens: results.reduce((sum, r) => sum + r.output_tokens, 0),
  usage_complete: results.every(r => r.usage_events > 0 && r.usage_events === r.chat_turns && !r.usage_incomplete && !r.error_code),
  estimated_cost_usd: results.every(r => r.usage_events > 0 && r.usage_events === r.chat_turns && !r.usage_incomplete && !r.error_code && rates[r.model]) ? results.reduce((sum, r) => sum + (r.input_tokens * rates[r.model].input + r.output_tokens * rates[r.model].output) / 1e6, 0) : null,
  recovered_turns: results.reduce((sum, r) => sum + (r.recovered_turns?.length ?? 0), 0),
  runs: results.length,
  literal_pass_count: results.filter(r => r.literal_pass).length,
  feasibility_adjusted_pass_count: results.filter(r => r.feasibility_adjusted_pass).length,
  constraint_violations: results.reduce((sum, r) => sum + r.violations.length, 0),
  tool_calls_complete: results.every(r => r.tool_calls_complete),
  mean_tool_calls: Number((results.reduce((sum, r) => sum + r.tool_calls, 0) / Math.max(1, results.length)).toFixed(2)),
  mean_latency_ms: Math.round(latencies.reduce((sum, value) => sum + value, 0) / Math.max(1, latencies.length)),
  p50_latency_ms: percentile(50),
  p95_latency_ms: percentile(95),
  impossible_exact_intents: [...IMPOSSIBLE_EXACT_INTENTS]
};

await mkdir(join('evals', 'results'), { recursive: true });
const stamp = new Date().toISOString().replaceAll(':', '-');
const jsonPath = join('evals', 'results', `intents-${stamp}.json`);
const mdPath = join('evals', 'results', `intents-${stamp}.md`);
await writeFile(jsonPath, JSON.stringify({ summary, results }, null, 2));
await writeFile(mdPath, `# ${summary.runs}-Intent Eval Results (${summary.started_at})

- **Target:** ${summary.target}
- **Model:** \`${summary.model}\`
- **Turns recovered from saved history:** ${summary.recovered_turns}
- **Runs:** ${summary.runs}
- **Literal pass:** ${summary.literal_pass_count}/${summary.runs}
- **Feasibility-adjusted pass:** ${summary.feasibility_adjusted_pass_count}/${summary.runs}
- **Constraint violations:** ${summary.constraint_violations}
- **Mean tool calls:** ${summary.mean_tool_calls}${summary.tool_calls_complete ? "" : " (lower bound: some turns lacked telemetry)"}
- **Estimated cost (USD):** ${summary.estimated_cost_usd ?? 'unavailable for the full run: some requests have incomplete usage'}
- **Reported usage only (USD):** ${summary.reported_usage_cost_usd ?? "unavailable"}
- **Cost note:** ${summary.pricing_note}
- **Grading limitation:** Automated checks are preliminary; review each intent against its requested dish, quantity, ETA and constraints before reporting task success.
- **Latency (mean / p50 / p95):** ${summary.mean_latency_ms} ms / ${summary.p50_latency_ms} ms / ${summary.p95_latency_ms} ms
`);
console.log(`\nSaved JSON report to ${jsonPath}\nSaved Markdown report to ${mdPath}`);
