# Twiggy Genie

Authenticated food ordering backend, MCP server (`@modelcontextprotocol/server` v2), and **Genie** AI chat assistant (Vercel AI SDK 7 + Gemini) built on Next.js 16 and PostgreSQL (Neon).

- **Live deployment:** https://twiggy-genie-web-blush.vercel.app/
- **Architecture:** [ARCHITECTURE.md](ARCHITECTURE.md)
- **Contributor guide:** [AGENTS.md](AGENTS.md)
- **Deployment checklist:** [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)
- **Evaluation & regression log:** [docs/EVAL_LOG.md](docs/EVAL_LOG.md)

## 60-Second Quickstart (Local)

Requires Node 22+, pnpm 10+, and PostgreSQL 17 (or Neon). Copy `.env.example` to `apps/web/.env.local` and fill in `DATABASE_URL`, `BETTER_AUTH_SECRET` (32+ chars), and optionally `GOOGLE_GENERATIVE_AI_API_KEY` (only needed for Genie chat).

```powershell
pnpm install --frozen-lockfile
$env:APP_URL = 'http://localhost:3000'
node --env-file=apps/web/.env.local packages/db/migrate.mjs
node --env-file=apps/web/.env.local packages/db/auth-migrate.mjs
pnpm dev
```

Open `http://localhost:3000` for Genie chat, or `http://localhost:3000/account` to sign up, save your delivery preferences (city, diet, allergens, optional budget), view order history, and generate personal MCP tokens.

## Issue a Test Token (Public Eval Contract)

```powershell
$base = 'https://twiggy-genie-web-blush.vercel.app'
$profile = @{ diet = 'veg'; allergens = @('peanut'); city = 'Bengaluru'; budget = 500 } | ConvertTo-Json
$token = (Invoke-RestMethod -Method Post -Uri "$base/api/eval/token" -ContentType 'application/json' -Body $profile).token
```

Every `POST /api/eval/token` call creates an isolated synthetic user with an empty cart/history and returns a 7-day bearer token (`twg_...`). Only its SHA-256 hash is stored. Accepted diets: `veg`, `jain`, `eggetarian`, `nonveg` (plus `vegetarian`, `non-veg`). Unknown diets or cities return HTTP `400`.

## Connect an MCP Client

Endpoint: `https://twiggy-genie-web-blush.vercel.app/mcp` (Streamable HTTP, `Authorization: Bearer <token>`).

### MCP Inspector
Choose **Streamable HTTP**, enter the `/mcp` URL and your `Bearer <token>` header, connect, and list tools.

### Cursor (`.cursor/mcp.json`)
```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "https://twiggy-genie-web-blush.vercel.app/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_TOKEN>"
      }
    }
  }
}
```

### Claude Desktop (via `mcp-remote`)
```json
{
  "mcpServers": {
    "twiggy-genie": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://twiggy-genie-web-blush.vercel.app/mcp", "--header", "Authorization:${AUTH_HEADER}"],
      "env": {
        "AUTH_HEADER": "Bearer <YOUR_TOKEN>"
      }
    }
  }
}
```

Personal accounts can copy pre-filled Cursor and Claude Desktop configs directly from `/account`.

### MCP Tools (10)

| Tool | Purpose |
| --- | --- |
| `search_restaurants` | Safe search by dish, cuisine, price, spice (0–5), ETA, and allergens; returns `relaxations[]` on no-match without ever relaxing diet or allergens. |
| `get_menu` | Full menu for a restaurant with `orderable` and `blocked_reasons[]` on every dish. |
| `add_to_cart` | Adds a dish with hard limits/exclusions; rejects closed restaurants and cross-city items. |
| `view_cart` | Shows current items, total, ETA, constraints, and budget warnings. |
| `update_cart_item` | Updates quantity (`0` removes) or atomically swaps with `replace_with_dish_id`. |
| `preview_order` | Revalidates policy, snapshots items/address/total, returns 10-minute `confirmation_id`. |
| `place_order` | Places strictly from a valid preview; requires a second separate confirmation when total > ₹2,000 or > profile `default_budget`. |
| `track_order` | Tracks one order or the latest order; records simulated status transitions. |
| `cancel_order` | Cancels in `PLACED` or `ACCEPTED` before `PREPARING` begins. |
| `get_order_history` | Returns past non-cancelled orders and most-ordered dishes. |

## Reviewer access and feature status

Open the live app in a private browser window and choose **Create an account** on `/account`; use a unique email and a password of at least eight characters. Email signup does not require a shared test password. Save a fictional delivery address and a supported city before using Genie. Google sign-in is configured but Google OAuth is in testing mode and is limited to approved test users. Each account has its own cart and orders. These are simulated orders; no actual food or payment is involved.

The available catalogue cities are Bengaluru, Mumbai, Delhi, Hyderabad, Pune and Chennai. Web chat streams responses, displays a tool trace, and shows a cart, preview and separate confirmation. The tracker receives SSE status updates in its panel; updates are not inserted as chat messages. Voice input and Hinglish support exist; voice output, shared group orders and weather suggestions are not implemented. Model availability can change, and a provider outage can cause a chat request to fail.

Production currently selects `gemini-3.5-flash-lite` through `GENIE_MODEL`. The original `gemini-3.8-flash` returned a provider 503 during a live test; the replacement completed a live search, preview, confirmation and simulated cancellation. There has not yet been a full comparative evaluation of both models.

## AI usage log

OpenAI Codex and Google Antigravity were used to assist with implementation, debugging, tests and documentation. The maintainer is responsible for reviewing the code, understanding the implementation and verifying every submission claim.

## Genie Chat & Features

- **Host-enforced confirmation**: `place_order` is excluded from the model's tools. Host code calls it only on a strict whole-message affirmation (`yes`, `confirm`, `go ahead`, `haan`, `haan ji`, `kar do`, `theek hai`, `order kar do`, `bhej do`) or the **Confirm order** button. `"yes but make it two"` is treated as an edit and invalidates the preview.
- **Persistent constraints**: Budget, ETA, diet, and allergen constraints extracted in chat can only tighten until the order completes.
- **Live SSE order tracking**: `/api/orders/[id]/events` pushes real-time status changes (`PLACED` → `ACCEPTED` → `PREPARING` → `OUT_FOR_DELIVERY` → `DELIVERED`) with automatic reconnect and a **Cancel order** button before preparation.
- **Bonus features**: Hinglish understanding and allergen synonyms (`moongphali`, `doodh`, `kaju`, `badam`, `gehu`, `anda`, `jhinga`), IST time-of-day starter suggestions, and feature-detected browser Web Speech API voice input.

## Testing & Evals

```powershell
pnpm typecheck                                      # TypeScript strict check
pnpm exec vitest run --exclude tests/mcp.test.ts    # Unit, 84k policy matrix, PGlite cart/orders, adversarial, graders
pnpm eval:adversarial                               # 15-case adversarial suite (no LLM needed)
pnpm build                                          # Production build
pnpm run test:mcp                                   # Full HTTP MCP contract suite (needs TEST_DATABASE_URL)
pnpm run test:remote https://twiggy-genie-web-blush.vercel.app # Live MCP smoke checks
```

| Suite | Status | Notes |
| --- | --- | --- |
| Policy matrix (3,000 × 4 × 7 = 84,000 checks) | Passing | Independent oracle comparison |
| Cart, orders, simulator, constraints, graders | Passing | Embedded PGlite + unit tests |
| Adversarial suite (15 cases, no LLM) | Passing | Allergens, diet traps, ₹2,000/₹2,001, 8 injected descriptions, confirmation replay/cross-user/tamper |
| Live production MCP suite | 22 passing | 2 DB-mutating tests skipped on prod; Inspector + SDK v1/v2 verified |
| End-to-end LLM eval | In progress; see evaluation log | Runner uses synthetic accounts and simulated orders; automated grading is preliminary and requires manual review. |

### Live evaluation: 27 December 2026 (diagnostic)

We attempted 25 sample intents against the deployed Flash Lite model using synthetic users and simulated orders. Seventeen attempts returned without a reported runner or agent error; four returned `AGENT_UNAVAILABLE`, and four encountered runner/network errors. Twelve attempts recorded a placed order and 13 recorded a preview. The mean tool-event count was 3.28 per attempt; it is a **lower bound** because the old deployment did not emit complete host-tool telemetry. Mean latency among the 21 attempts with measured latency was 19,153 ms (p50 12,818 ms; p95 60,239 ms); the four network-error attempts did not retain timing. Cost is **unavailable** because that deployment did not emit token usage.

**This is not a valid task-success score.** The runner version used for this diagnostic pass could count an unrelated alternative as a literal success: intent 6 requested a restaurant missing from the catalogue, but placed a chocolate brownie and was marked successful. It also lacked complete per-turn usage and timing. The original machine report is retained for transparency with a warning. Subsequent local changes add checks and usage telemetry, but they have not yet been deployed or evaluated. Re-run at least 25 intents after deploying, inspect each outcome, and publish verified task success and cost before claiming the eval requirement is complete. No violation was detected by this limited checker; that is not evidence of zero violations across all constraints.

### Feasibility Note on `data/intents.json`
17 of the 40 sample intents (`3, 5, 6, 10, 12, 15, 17, 19, 20, 24, 26, 29, 31, 33, 34, 38, 40`) cannot be satisfied literally against open restaurants in the supplied dataset (missing restaurant `"Spice House 7"`, no chicken/paneer biryani in Pune/Delhi, soy in Chinese dishes, allergen-is-dish requests). `evals/graders.ts` reports both **literal** and **feasibility-adjusted** success rates so impossible requests are scored transparently.

## Key Assumptions & Known Limits

- **Availability**: `is_open` alone controls ordering; `open_hours` is display-only so graders work at any hour.
- **Pricing**: `total = sum(price * quantity)` in whole rupees. No delivery fee, tax, or packaging charge.
- **Cross-city orders**: Rejected with `OUT_OF_DELIVERY_AREA`.
- **Unverified allergens**: Allergens outside the 7 dataset tags (e.g., `fish`, `sesame`) block dish-name matches and emit explicit warnings. Cross-contact cannot be verified from the JSON snapshot.
- **High-value threshold**: Single orders strictly above ₹2,000 require a second confirmation; split orders are not aggregated.
- **Public eval route**: `POST /api/eval/token` is intentionally unauthenticated per the eval contract and creates only isolated synthetic users.
- **External MCP clients**: The server proves preview, version, expiry, and single use, but cannot independently verify human approval outside Genie.
- **Simulator speed**: Controlled via `SIM_SPEED` (default `1`: `ACCEPTED` 15s, `PREPARING` 60s, `OUT_FOR_DELIVERY` 120s, `DELIVERED` 210s).

### Running the intent evaluation

With a deployment that includes the usage-telemetry update, run `node evals/run.mjs --intents --limit 25 --url https://YOUR-DEPLOYMENT`. The runner makes model requests, creates synthetic accounts and simulated orders, and checkpoints each attempt under `evals/results/`. It does **not** enforce a spending cap. Check provider quotas and billing before running. Reports distinguish provider/network failures and label cost unavailable when usage is missing; the dated model prices are estimates, not a bill. Review individual results against the full request (dish, quantity, ETA, diet and allergens) before treating preliminary automated counts as task success.
