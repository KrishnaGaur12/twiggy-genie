# Milestone 4 • Deploy and verify the ordering service

## 1. Prepare Neon

Use a fresh PostgreSQL database. The app's functions use Singapore (sin1), so choose AWS Singapore in Neon. The app reads its menu snapshot from the repository. The three SQL migrations create tables for users, tokens, carts, orders and confirmations.

In PowerShell at the repository root, copy this project’s SQL as a single transaction.

```powershell
$files = 'cart.sql','orders.sql','tokens.sql'
$sql = foreach ($file in $files) { Get-Content -Raw "packages\db\$file" }
("BEGIN;`n" + ($sql -join "`n") + "`nCOMMIT;") | Set-Clipboard
```

Paste the clipboard into Neon SQL Editor on your production branch and run it. Then run this query separately. The result should be 9.

```sql
SELECT count(*) AS tables_ready
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name IN ('carts','cart_items','confirmations','orders','order_items',
                     'order_events','eval_users','access_tokens','request_windows');
```

If Neon SQL Editor cannot connect, the Vercel production build can run these same migrations. Enable MIGRATE_ON_BUILD=1 only in Production for the first deployment. Leave the build command at its default. After Next.js builds successfully the web workspace runs the same migration in a transaction. The hook is disabled for local and preview builds. Once /api/health is healthy remove MIGRATE_ON_BUILD from future builds. All existing creation statements are idempotent.

Alternatively, run pnpm run db:migrate with a direct DATABASE_URL in your private shell. Use one migration method. Never assign the production database to TEST_DATABASE_URL.

## 2. Import the pushed commit into Vercel

1. Import the GitHub repository from [Vercel New Project](https://vercel.com/new). Choose main as the production branch.
2. Choose **apps/web** as the Root Directory and **Next.js** as the framework. Enable **Include source files outside of the Root Directory in the Build Step**. Shared modules in packages and data are required. Leave build, install and output overrides off. Use Node 22.x.
3. In the Neon project, open Connect with pooling enabled. Copy the full connection string including the TLS settings. In Vercel set DATABASE_URL to this value for Production. Use a separate database or branch for previews. Set SIM_SPEED to 1. No model API key is used here.
4. Leave APP_URL unset for the automatic Vercel production domain. If using a custom domain or a different alias, explicitly set APP_URL to the exact public HTTPS origin without /mcp. Set MCP_ALLOWED_ORIGINS to the exact local Inspector origin if using a direct browser transport. Keep TRUST_PROXY at 0 on Vercel. Apply environment changes with a new deployment.
5. Deploy, check the commit against GitHub and open the stable production domain in a private window. Standard Protection permits production-domain requests while protecting previews. The root currently provides endpoint discovery. /api/health should show status ok, 120 restaurants and 3000 dishes.

## 3. Test the public endpoint

Run from the root in PowerShell after installing dependencies. Use the stable public origin, not the deployment dashboard or a branch preview. The suite generates synthetic users and simulated orders on this host. It requires no database credentials. Never put a token in the URL.

```powershell
$base = 'https://YOUR-PRODUCTION-DOMAIN'
pnpm run test:remote $base
```

Expect 22 HTTP passes and two local-only skips. Token revocation, expiry manipulation and setting the rate counter require the local disposable schema. Run pnpm run test:mcp for all 24 checks with TEST_DATABASE_URL pointed at a disposable local instance. Official v1 and v2 clients must each place, track and cancel an order.

- A Vercel HTML sign-in screen usually indicates a protected preview URL.
- A 503 on health calls for checking the pooled URL, the selected branch and all three migrations.
- A 403 on the token or MCP route calls for matching APP_URL, the Host header and allowed origins. Use the public production address throughout.
- An unauthenticated /mcp request should return HTTP 401. Only an authenticated client can discover tools.
- A 429 indicates a rate limit. Wait for the Retry-After interval before rerunning.

## 4. Place two separate simulated orders

Generate a fresh token in PowerShell for each client. Paste the clipboard only into a private header field. Keep credentials out of screenshots and Git.

```powershell
$profile = @{city='Bengaluru';diet='veg';allergens=@('peanut');budget=500} | ConvertTo-Json
$token = (Invoke-RestMethod -Method Post -Uri "$base/api/eval/token" -ContentType 'application/json' -Body $profile).token
"Bearer $token" | Set-Clipboard
```

**Inspector.** Start the official MCP Inspector with a compatible Node runtime. Pick Streamable HTTP, enter the full production URL ending in /mcp, and set the Authorization header to the clipboard value. If the form provides a Bearer scheme selector, use just the token there. List tools. Run search_restaurants with max_price 300, choose an orderable matching dish, add one by dish_id, then run preview_order. Check the item, address and total. If you approve, pass confirmation_id to place_order. Check status placed and run track_order. Record the order ID and status without recording authentication data.

**Cursor.** Create a fresh synthetic user. In Cursor's global MCP settings add the following entry under mcpServers in your private user configuration, preserving existing servers. Use the actual domain and replace the complete Authorization value with the clipboard text.

```json
{
  "mcpServers": {
    "twiggy": {
      "url": "https://YOUR-PRODUCTION-DOMAIN/mcp",
      "headers": { "Authorization": "Bearer YOUR_PRIVATE_EVAL_TOKEN" }
    }
  }
}
```

Enable the connection. In a new Agent chat say “Use Twiggy to find a vegetarian dish below ₹300 with no peanuts. Add one and show me the preview. Wait for my approval.” Verify the preview, then give explicit approval in a separate message and ask to track the order. Verify the two clients used different user histories. Keep the MCP client’s approval prompts enabled.

## Evidence

Record the public URL, deployed commit, test counts and the two client outcomes in the README after checking them. The SDK contract tests alone do not establish a production Inspector or Cursor order.

## Final shared-group migration and post-push checks

The final feature commit adds `packages/db/groups.sql`; run the updated `db:migrate` or the existing gated Vercel production build hook. With explicit maintainer approval, Production MIGRATE_ON_BUILD is temporarily set to 1 for this push. Do not redeploy the old commit to test the group feature: push the new migration and application together. After deployment, verify the three group tables, exercise an invitation with two separate accounts, and restore MIGRATE_ON_BUILD=0.

Check /api/health, the public page in a private window, group creation/join/contributions/host preview/two-step checkout, tracking messages in chat and opt-in voice playback. Check /api/weather?city=Delhi for a valid response or a graceful unavailable response. Repeat the 25-case evaluation against the newly deployed version; keep the old measured baseline and diagnostic retries separate.
