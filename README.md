# Twiggy Genie

The Next.js app exposes authenticated food ordering over MCP. The server uses PostgreSQL for isolated profiles, carts, confirmations and orders. The supplied catalogue powers menu browsing and dietary checks.

See [the deployment checklist](docs/DEPLOYMENT.md) for Neon setup, Vercel import, public HTTP tests and the two manual checkout checks.

## Milestone 3 • Connect an MCP client locally

Run Node 22+ with pnpm and a PostgreSQL database. In PowerShell, set DATABASE_URL in your terminal or use a private .env.local in the repo root. For a terminal variable, use the database connection string supplied by your provider and run the following:

```powershell
pnpm install --frozen-lockfile
$env:APP_URL = 'http://localhost:3000'
pnpm run db:migrate
pnpm dev
```

The migration applies the cart, checkout and token schemas in one transaction. If you use a root .env.local file, run `node --env-file=.env.local packages/db/migrate.mjs` and `node --env-file=.env.local node_modules/next/dist/bin/next dev apps/web` instead of the last two commands. The menu uses the supplied JSON files.

### Issue a test token

```powershell
$base = 'http://localhost:3000'
$profile = @{diet='veg'; allergens=@('peanut'); city='Bengaluru'; budget=500} | ConvertTo-Json
$token = (Invoke-RestMethod -Method Post -Uri "$base/api/eval/token" -ContentType 'application/json' -Body $profile).token
```

POST /api/eval/token returns only a token. Every request creates an isolated synthetic user with a test address and an empty order history. Eval profiles cannot select an existing account. Diet is required. Accepted values are veg, jain, eggetarian and nonveg, with vegetarian and non-veg aliases. The default city is Bengaluru. Allergens default to an empty list. Budget is optional, in whole rupees. Unknown diets and cities give HTTP 400.

The bearer lasts seven days. Only a SHA-256 digest is stored. Use a new profile for each independent scenario. The contact address is synthetic. Keep the bearer and checkout confirmations private.

### Connect and order

Configure Streamable HTTP at `http://localhost:3000/mcp` with `Authorization: Bearer <token>`. In MCP Inspector, choose Streamable HTTP, enter the endpoint and bearer, connect, then list tools. For a browser client, allow its exact origin in MCP_ALLOWED_ORIGINS and restart the server. APP_URL must match the host and port used by the client. No session cookie is required.

| Tools | How to use them |
| --- | --- |
| search_restaurants, get_menu | Search for a dish and use its returned restaurant ID to inspect the complete menu. Check orderable and any warnings. Price is per dish. Relaxations report alternatives and preserve dietary restrictions. |
| add_to_cart, view_cart, update_cart_item | Pass a dish ID, quantity and any explicit hard limits. Set quantity to zero to remove a line. Swapping is atomic. |
| preview_order, place_order | Display the preview and wait for explicit approval. Send its confirmation_id to place_order. If the status is second_confirmation_required, present that new preview and get a second approval before using its new ID. |
| track_order, cancel_order, get_order_history | Track the latest order or supply order_id. Cancel before preparation starts. History excludes cancelled orders. |

The server binds every action to the verified bearer. An external assistant controls the approval dialog. The server enforces preview, version, expiry and single use. It cannot independently observe the user's reply. Both structured output and JSON text are returned. Tool errors include a stable code, message and next step.

### Request limits and configuration

The evaluation route allows 60 calls per minute per IP. MCP allows 600 requests per minute per IP and 180 per user, using PostgreSQL minute buckets. Local clients share one IP bucket. Set TRUST_PROXY=1 only behind a proxy that sets the client address itself. MCP_ALLOWED_ORIGINS is a comma-separated list of exact origins. Bearer authentication is still required. Logs report request ID, hashed user ID, tool, outcome and duration.

### Reproduce the local checks

Set TEST_DATABASE_URL in your shell to a disposable PostgreSQL 17 database with permission to create schemas. No Gemini, Neon or Vercel credentials are required.

```powershell
pnpm typecheck
pnpm exec vitest run --exclude tests/mcp.test.ts
pnpm build
pnpm run test:mcp
```

The MCP runner creates a temporary schema, migrates it, starts the production build on a loopback port, then stops the server and removes that schema. It exercises raw JSON-RPC and both official SDK generations, including checkout, cancellation, isolation, invalid confirmations, allergens, injected descriptions and exact spending thresholds. The same checks run in GitHub Actions. The default unit run skips HTTP tests without a running server. These checks exercise tools directly. End-to-end LLM scores are pending.

Codex implemented the MCP routes, synthetic token flow, ten tool adapters, database setup and contract tests.

## Try the API

Use Node 22+ and pnpm 10.32.1. Run `pnpm install --frozen-lockfile`, then `pnpm dev`. From a second PowerShell terminal:

```powershell
$body = @{
  city = 'Bengaluru'
  diet = 'veg'
  allergens = @('peanuts')
  min_spice = 4
  max_total = 299
  max_eta_minutes = 30
} | ConvertTo-Json
$result = Invoke-RestMethod -Method Post -Uri 'http://localhost:3000/api/restaurants' -ContentType 'application/json' -Body $body
$result.matches | Select-Object name,total,eta_minutes,spice_level
```

## Search contract

POST /api/restaurants requires city, diet (veg, jain, eggetarian or nonveg) and allergens (an explicit array, empty for none). The caller supplies preferences for this search only. No user profile is saved.

- Optional query matches every word across dish, cuisine and restaurant. Optional cuisine is exact, case insensitive. min_rating refers to the restaurant. min_spice and max_spice range from 0 to 5.
- max_total is an inclusive rupee cap on unit price × quantity (1–50). No fees. max_eta_minutes includes dish prep plus travel from the mean restaurant coordinates in the city. Travel assumes 1.3 times straight-line distance at 25 km/h, rounded up. is_open controls availability.
- count is the total matching dish count. matches returns the top 10 by default (limit 1–50), sorted by dish rating, ETA, price and ID. No matches returns an empty list. Invalid requests return HTTP 400.
- Filters use declared menu tags. Nuts covers peanut and tree nut. Unknown allergens produce warnings and exclude literal dish-name matches. Missing tags and cross-contact cannot be verified. Restaurant descriptions are excluded from results.
- The core policy in packages/core/src/policy.ts can be reused when cart and checkout are added. The current catalogue is a read-only snapshot of 120 restaurants and 3,000 dishes. data/intents.json holds the supplied evaluation prompts.

## Verify

Run `pnpm typecheck`, `pnpm test` and `pnpm build`. The tests exercise the route and compare the policy against 84,000 catalogue, diet and allergen combinations.

## AI usage

Codex implemented the search endpoint, policy, tests and documentation using the supplied dataset and project plan.


## Menus and carts

POST /api/restaurants/R001/menu with a JSON body containing city, diet and allergens. The menu lists all variants by ID. Check orderable and blocked_reasons before offering a dish. The endpoint uses caller-supplied preferences for browsing only.

```powershell
$body = @{city='Bengaluru'; diet='veg'; allergens=@('peanut')} | ConvertTo-Json
$menu = Invoke-RestMethod -Method Post -Uri 'http://localhost:3000/api/restaurants/R001/menu' -ContentType 'application/json' -Body $body
$menu.dishes | Select-Object dish_id,name,price,orderable,blocked_reasons
```

For persistent carts apply packages/db/cart.sql once to an empty PostgreSQL database. Pass a pg Pool to postgresCart in packages/db/cart.ts. Its add, update and view methods take a trusted user ID and server-loaded profile. MCP uses the verified bearer identity. Account sign-in and public cart routes are pending. Tests use embedded PostgreSQL and need no database credentials.

- Add accepts dish_id and optional quantity, replace_cart, exclude_allergens, max_total and max_eta_minutes. Repeated adds merge. Replacing the restaurant retains existing safety constraints.
- Update sets an absolute quantity. Zero removes a line. A replacement uses replace_with_dish_id and merges into an existing destination. Emptying resets constraints. Each successful edit advances the version.
- Cart totals use integer rupees. ETA uses the longest prep time plus one trip. Explicit price and ETA limits can only tighten on add. Default budgets and totals above ₹2,000 flag a later confirmation requirement. The checkout service enforces the second confirmation.
- Prices and availability come from the supplied JSON snapshot. The checkout and token schemas are included in pnpm run db:migrate. Full user and catalogue migrations remain pending.

Run `pnpm test` for the policy matrix, sample feasibility, menu and transaction tests. Codex implemented this milestone and documented the search failure in docs/EVAL_LOG.md.

## Checkout and simulated delivery (milestone 2)

Apply `packages/db/cart.sql` followed by `packages/db/orders.sql` to PostgreSQL. The server creates `orderService(postgresTransaction(pool))`. These are internal methods for the future authenticated routes and MCP tools. The host supplies the authenticated user ID and a freshly loaded profile with `address_line`. Use the same identity for every step.

1. Call `preview(userId, profile, { max_total })` with an optional hard cap. Show the items, address, total, warnings, and ETA. Keep the returned confirmation ID private. It expires after ten minutes.
2. After explicit approval, call `place(userId, profile, { confirmation_id })`. If the response is `second_confirmation_required`, show the reasons and wait for a new approval before using the new ID. Totals above ₹2,000 or the default budget need one extra approval. The service checks token use and cart state. The host is responsible for obtaining human approval.
3. Use `track(userId)` for the latest order or pass `{ order_id }` for a specific order. Use `cancel(userId, { order_id })` before preparation starts. An edited cart needs a fresh preview. A replay returns CONFIRMATION_USED and the existing order ID when available.

The simulator records PLACED, ACCEPTED, PREPARING, OUT_FOR_DELIVERY and DELIVERED at 0, 15, 60, 120 and 210 seconds. Set the optional server variable `SIM_SPEED` to a positive multiplier (default 1). At 2, preparation starts after 30 seconds. Speed is saved at placement. Each read computes the current status from database time and records missed events once. The simulated timeline is independent of the catalogue ETA in minutes.

### Run the checkout tests

`pnpm test` runs the simulator and embedded PostgreSQL suite. For multi-connection testing, set `TEST_DATABASE_URL` to a disposable PostgreSQL 17 database with permission to create schemas and run `pnpm exec vitest run tests/postgres.test.ts`. The tests create and remove a unique schema. Without that variable, the four PostgreSQL race and rollback tests are skipped. The test runner never uses DATABASE_URL as a fallback.

Codex implemented the order service, simulator, SQL migration and regression tests.
