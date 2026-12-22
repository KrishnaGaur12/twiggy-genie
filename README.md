# Twiggy Genie • Menu search

The first feature is a read-only Next.js search API over the supplied challenge catalogue. No API key or database account is required. There is no browser UI yet.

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

