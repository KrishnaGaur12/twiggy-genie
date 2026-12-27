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

The available catalogue cities are Bengaluru, Mumbai, Delhi, Hyderabad, Pune and Chennai. Web chat streams responses, displays a tool trace, and shows a cart, preview and separate confirmation. The deployed tracker receives SSE status updates in its panel. The current working tree additionally inserts deduplicated status messages into chat, adds opt-in browser speech output, shared group orders and weather suggestions; these additions require the next push and deployment before claiming they work live. Model availability can change, and a provider outage can cause a chat request to fail.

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
| Live production MCP suite | 22 applicable checks verified | Latest run: 21 passed + one ECONNRESET case passed on targeted retry; 2 DB-mutating cases skipped on prod |
| End-to-end LLM eval | 25 attempts completed; preliminary results below | Runner uses synthetic accounts and simulated orders; automated grading is preliminary and requires manual review. |

### Live evaluation: 27 December 2026

The corrected runner attempted the first 25 supplied intents once against production using `gemini-3.5-flash-lite` and synthetic accounts. This run followed deployment of commit `ccc633a`; subsequent UI changes are tested separately. The JSON and Markdown reports are in `evals/results/intents-2026-12-27T13-12-37.371Z.*`.

| Measurement | Result |
| --- | --- |
| Preliminary literal pass | 17/25 (68%) |
| Preliminary feasibility-adjusted pass | 19/25 (76%) |
| Provider/agent failures | 2 (intents 3, 16) |
| Runner/network failures | 2 (intents 6, 21) |
| Other adjusted failures | 2 (intents 10, 20) |
| Detected constraint violations | 0 in the checker's covered constraints |
| Mean latency / p50 / p95 | 22,314 / 15,682 / 73,658 ms |
| Mean tool calls | 4.56, lower bound because network failures lost telemetry |
| Reported input / output tokens | 310,953 / 3,880 |
| Estimated cost for reported usage | $0.102986; partial coverage only |
| Full run cost / actual bill | Unavailable / unverified |

Usage telemetry is now live. The partial cost uses Google's published Standard paid rates of $0.30 input and $2.50 output per million tokens, checked on 27 December 2026 ([source](https://aistudio.google.com/docs/pricing#gemini-3.5-flash-lite)). Failed requests may incur usage missing from the report; this is not a full cost total, spending cap or actual bill. Cached-token discounts and billing may differ.

These are **preliminary automated scores**, not a complete semantic review. The scorer checks selected dishes, quantities, spice, ETA, stored-profile safety, and expected outcomes; it does not fully grade every natural-language requirement or scripted follow-up. For example, clarification cases grade the question rather than every condition of a later scripted choice. Do not claim universal zero violations. This completes a 25-case measured run, not the plan's 40 intents × 3 repetitions or a model comparison. Provider/network reliability and unsuccessful intents remain documented limitations.

Earlier reports from 12:52 UTC are retained as invalid diagnostic scores because the old scorer could count unrelated alternatives as literal success. They must not be used as submission success numbers.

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

### Latest submission smoke check

After UI commit `785736f`, Vercel Production is Ready, typecheck and production build pass, and local tests report 78 passing with 5 PostgreSQL-only skips. A fresh private Brave window loaded publicly, signed in with a synthetic email account, searched and previewed a vegetarian peanut-excluded dish, explicitly placed the INR 92 simulated order, showed the empty cart and live PLACED tracker, and cancelled to CANCELLED. An expired preview was rejected before the fresh preview was requested. Earlier Google sign-in worked for an approved OAuth test user. See `docs/EVAL_LOG.md` for exact scope and remaining limitations.

### Running the intent evaluation

With a deployment that includes the usage-telemetry update, run `node evals/run.mjs --intents --limit 25 --url https://YOUR-DEPLOYMENT`. The runner makes model requests, creates synthetic accounts and simulated orders, and checkpoints each attempt under `evals/results/`. It does **not** enforce a spending cap. Check provider quotas and billing before running. Reports distinguish provider/network failures and label cost unavailable when usage is missing; the dated model prices are estimates, not a bill. Review individual results against the full request (dish, quantity, ETA, diet and allergens) before treating preliminary automated counts as task success.

## Final feature additions

The existing styles, animations and page layout are preserved. The composer has one additional **Voice off/on** control, the cart subtitle links to **Group order**, and weather changes a suggestion in the existing pill row.

- **Tracking in chat:** SSE and polling updates append one chat bubble per order/status. Reconnects do not duplicate messages. Model deltas target their own message ID so simultaneous tracking updates cannot corrupt a streaming reply. These status bubbles are local to the open page; reconnecting reconstructs them from the order timeline.
- **Speech output:** enable Voice on to read the latest reply and subsequent completed replies. A voice-input transcript also enables spoken replies. Voice off, a new request or microphone activation cancels speech. Input still goes into the composer for review; speaking “yes” does not submit or order by itself. Browser/OS voice availability varies; synthesized speech was verified with a mocked browser engine, not an audible production recording. [Browser API](https://developer.mozilla.org/en-US/docs/Web/API/SpeechSynthesis/speak).
- **Weather:** the city-level `/api/weather` endpoint reads temperature and precipitation from [Open-Meteo](https://open-meteo.com/en/docs), caches for 15 minutes and falls back to time-of-day suggestions on failure. Only fixed city coordinates are sent, never account details or an address. Weather is an optional suggestion; ordinary menu and safety checks still apply.
- **Shared groups:** open `/group`, choose an open restaurant and create a group. Copy the invitation link to friends. Each friend signs in separately, saves preferences, opens the link and joins. Invitations expire in 24 hours, support up to 12 members and are stored only as hashes. Each member edits only their own contribution. Shared food must satisfy the intersection of all participants' diets and all their allergens; an incompatible join is rejected. Refresh retrieves friends' changes. Only the host sees the delivery preview and confirms checkout; high totals require a second confirmation. Group orders use an isolated group cart, preserve personal carts and show their own status on the group page. They are not inserted into personal order history.
- **Agent fixes:** named restaurants are enforced in code; a model cannot silently substitute another venue. Less-spicy replacements must satisfy a code-enforced ceiling below the previous cart's maximum spice. Read-only MCP requests may retry once; mutations and checkout are never replayed. Safe no-match explanations or already verified previews survive a later model interruption. Completed-step usage is retained when possible, with incomplete cost still labelled incomplete.

New local tests exercise real embedded PostgreSQL cart/order/group services. Multi-turn host tests use a scripted model and MCP boundary; they establish quantity edits, same-restaurant swaps, removal, clarification, budget/allergen persistence and confirmation behavior, not a new Gemini end-to-end pass rate.

**Deployment:** the new `packages/db/groups.sql` migration creates `group_orders`, `group_members` and `group_lines`. `db:migrate` includes it. With the maintainer's approval, Vercel Production `MIGRATE_ON_BUILD=1` was used for the feature deployment. The default `apps/web` build hook runs migrations after a successful build. The flag was restored to `0` and the same commit was redeployed successfully after live group checkout verification.

**Targeted production retry:** `node evals/run.mjs --intents --ids 3,6,10,16,20,21 --url https://twiggy-genie-web-blush.vercel.app` attempted the six earlier failures on the old deployed version: 2/6 literal, 3/6 feasibility-adjusted, with one agent failure and one network failure. This is a diagnostic subset, not a replacement for the 25-case baseline. Report: `evals/results/intents-2026-12-27T17-27-06.535Z.json`. New host fixes had not been deployed during that retry; do not claim all failed cases are resolved in production.

Final local validation for these additions: **91 tests passed, 5 PostgreSQL-only checks skipped; typecheck and production build passed**. The group address-redaction regression passed separately. The live verification and remaining limitations are recorded below.

## Production verification — a1d02ad

Vercel reported the feature commit Ready. `/api/health` returned OK; a live authenticated group create, item add, preview, simulated checkout and tracking read succeeded, confirming the group tables exist. Weather returned Open-Meteo data. The private browser displayed the new group link and voice toggle, which switched on and off. Audible playback and a two-account invitation were not independently verified. Production `MIGRATE_ON_BUILD` was restored to `0` and the same commit redeployed Ready.

The paced 25-intent production evaluation recorded **12/25 literal**, **13/25 feasibility-adjusted**, and **0 detected constraint violations**. Seven cases returned `AGENT_UNAVAILABLE`, four had runner/network errors, and one other case did not pass the adjusted checks. Mean latency was 10.7 s, p50 10.6 s, p95 21.7 s. Mean tool calls were 2.48 as a lower bound. Usage was incomplete, so the full cost is unknown. Report: `evals/results/intents-2026-12-27T17-54-49.404Z.json`. The live “make it two” edit produced a preview; the subsequent less-spicy edit initially returned `AGENT_UNAVAILABLE`. A single retry produced a preview, explicit confirmation placed the simulated order, and the SSE endpoint returned an order event. These results leave production agent reliability unverified. The earlier baseline remains separate.

## Agent reliability fixes — local verification

Long-running chat turns now use a separate two-connection pool. Token creation and cleanup reuse the checked-out connection, and telemetry failures cannot prevent cleanup. Read-only MCP initialization and calls can retry once for transient failures; cart and checkout mutations are never automatically retried. Rate-limit and authentication errors are not retried. Failure logs contain the stage and numeric HTTP status only.

If the model stops after a successful cart edit, the host attempts a fresh policy-validated preview and still requires explicit confirmation. Numbered, single-dish order requests enforce the requested dish and quantity before preview. Generic and multi-item requests continue through the agent. The parser covers common English forms and does not guarantee arbitrary language understanding.

Local typecheck, production build and regression tests passed. These fixes require a new deployment and a fresh production evaluation. The previous 25-case report remains unchanged and does not measure these fixes. No database migration is required for this change.
