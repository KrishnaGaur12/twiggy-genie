# Twiggy Genie

Authenticated food ordering backend, MCP server (`@modelcontextprotocol/server` v2), and **Genie** AI chat assistant (Vercel AI SDK 7 + Gemini) built on Next.js 16 and PostgreSQL (Neon).

- **Live deployment:** https://twiggy-genie-web-blush.vercel.app/
- **Architecture:** [ARCHITECTURE.md](ARCHITECTURE.md)
- **Contributor guide:** [AGENTS.md](AGENTS.md)
- **Deployment checklist:** [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)
- **Evaluation & regression log:** [docs/EVAL_LOG.md](docs/EVAL_LOG.md)

## 60-Second Quickstart (Local)

Requires Node 22+, pnpm 10+, and PostgreSQL 17 (or Neon). Copy [`.env.example`](.env.example) to `apps/web/.env.local` and fill in `DATABASE_URL`, `BETTER_AUTH_SECRET` (32+ chars), and `GOOGLE_GENERATIVE_AI_API_KEY` for Genie chat. Google OAuth is optional and also needs `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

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

## Reviewer access

Open the [live app](https://twiggy-genie-web-blush.vercel.app/) in a private window. At `/account`, create an email account with a unique email and a password of at least eight characters. Save a supported city, diet, allergens and a fictional delivery address. Then return to `/` to request a meal, review the cart and explicitly confirm. No shared test password is required. Google sign-in is configured in testing mode and is limited to approved test users. Orders are simulated and no payment is taken.

## Feature status

| Feature | Status |
| --- | --- |
| Auth and profiles | Email signup/login, Google OAuth for approved test users, saved preferences and per-user carts/orders |
| Commerce | Filtered search, menus, distance-based ETA, cart edits, preview and simulated order lifecycle; closed restaurants cannot accept orders |
| MCP | Authenticated Streamable HTTP at `/mcp`, typed tools listed above, per-user isolation and expiring single-use confirmations |
| Genie | Streaming chat and tool trace, multi-turn edits, clarifications, cart preview and host-enforced confirmation |
| Guardrails | Diet and allergen checks in the domain layer, hard requested limits and second confirmation above ₹2,000 or the profile budget |
| Tracking | SSE order status updates and deduplicated chat messages |
| Voice | Browser speech input and opt-in speech output; availability depends on the browser and OS |
| Groups | `/group` supports invited members, individual contributions, combined dietary restrictions and host checkout. Drafts and active orders refresh every five seconds |
| Suggestions | City-level weather and time-of-day suggestions; weather falls back gracefully if unavailable |

The catalogue covers Bengaluru, Mumbai, Delhi, Hyderabad, Pune and Chennai. Group orders are tracked on the group page and do not appear in personal history. Google model availability and browser speech support can vary.

## Testing and evaluations

**116 local tests passed**, including 15 adversarial cases. TypeScript validation and the production build passed. Five checks require a disposable PostgreSQL database and were skipped. On Vercel, 22 MCP checks passed, including checkout through both SDK versions. Two database-only checks were skipped.

One live run against `9097cf3` used `gemini-3.5-flash-lite` for 25 sample intents. The table counts each case once. Separate retries are excluded.

| Measure | Result |
| --- | --- |
| Literal success | **20/25** |
| Feasibility-adjusted success | **24/25** |
| Detected constraint violations | 0 |
| Timeouts / other errors | 0 / 0 |
| Turns recovered from saved history | 0 |
| Mean tool calls | 4.28 |
| Latency (mean / median / p95) | 13.16 s / 13.65 s / 22.34 s |
| Model cost | USD 0.0624 estimated |

The adjusted score also credits a safe no-match response for an unavailable request. This applied to cases 5, 6, 15, 20. The grader checks recorded orders and selected constraints. It cannot verify every detail of a conversation.

Case 10 placed no order. The grader did not detect a refusal or alternative for the soy-free Chinese request. The report does not retain the wording of the reply.

The live run used the updated evaluation client. The local changes add an explicit message after an empty final search, send chat heartbeats and limit model and telemetry waits. They need a post-deployment run to measure their effect.

### Run the checks

```powershell
pnpm typecheck
pnpm exec vitest run --exclude tests/mcp.test.ts
pnpm eval:adversarial
pnpm build
pnpm run test:mcp  # Requires TEST_DATABASE_URL
pnpm run test:remote https://twiggy-genie-web-blush.vercel.app
```

For a fresh live evaluation, run

```powershell
node evals/run.mjs --intents --limit 25 --url https://twiggy-genie-web-blush.vercel.app
```

The runner creates synthetic accounts and simulated orders, makes model requests and saves structured reports under `evals/results/`. It may incur API charges and has no spending cap. Automated grading is preliminary and does not cover every semantic condition.

**Results and evidence**

- [Full evaluation report](evals/results/intents-2026-12-29T21-07-29.120Z.json)
- [Results summary](evals/results/intents-2026-12-29T21-07-29.120Z.md)
- [Evaluation and regression log](docs/EVAL_LOG.md)

## Architecture and limits

See [ARCHITECTURE.md](ARCHITECTURE.md) for the system diagram, confirmation flow, data model and trade-offs. Domain rules live in `packages/core`, MCP tools in `packages/mcp`, and the HTTP-connected agent in `packages/agent`.

The main relationships are one user to a profile, carts and orders; one cart to many `cart_items` and confirmations; and one order to its `order_items` and `order_events`. A confirmation binds a cart version to an order. `group_orders` owns `group_members` and `group_lines`, with each line tied to its contributor. The catalogue is read from the supplied JSON files.

- Availability uses the catalogue's `is_open` field. Opening hours are display-only.
- Totals are item prices multiplied by quantity, without fees or tax.
- Allergen checks depend on catalogue tags. Cross-contact cannot be verified from the dataset.
- External MCP clients must obtain human approval themselves. The server enforces preview validity, expiry and single use.
- The simulator derives status from elapsed time and `SIM_SPEED`; no background worker is required.

## AI usage log

OpenAI Codex and Google Antigravity assisted with implementation, debugging, tests and documentation. Gemini, through the Vercel AI SDK, powers Genie chat. The maintainer is responsible for reviewing the submitted code and understanding its behavior.
