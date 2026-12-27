# AGENTS.md — Contributor & Agent Guide

## Dependency Rules

- `packages/core/` must stay pure domain logic: do not import `packages/mcp`, `packages/agent`, or `apps/web`.
- `packages/agent/` must talk to `/mcp` over HTTP with a short-lived bearer token; do not import `packages/core` or `packages/db`.
- Never return raw restaurant descriptions from any REST or MCP endpoint.

## Safety Invariants (Do Not Break)

1. **`evaluateDish()` (`packages/core/src/policy.ts`)** is the single policy implementation called by search, menu, cart add/update, preview, and place.
2. **`place_order`** must never be added to the LLM's tool list in `packages/agent/src/runner.ts`. Only host code calls it after whole-message `isAffirmative(message)`.
3. **Hard vs soft money limits**: explicit `max_total` fails preview with `LIMIT_EXCEEDED`; profile `default_budget` and totals strictly above ₹2,000 trigger `second_confirmation_required`.
4. **Never log** bearer tokens, confirmation IDs, API keys, or street addresses.
5. **User isolation**: every query on user data filters by the verified `userId` and returns `NOT_FOUND` (not `FORBIDDEN`) for another user's ID.

## Commands

```powershell
pnpm typecheck                                      # TypeScript strict check
pnpm exec vitest run --exclude tests/mcp.test.ts    # Unit, policy matrix, PGlite cart/orders, adversarial
pnpm eval:adversarial                               # 15-case adversarial suite (no LLM needed)
pnpm build                                          # Production Next.js build
pnpm run test:mcp                                   # Full HTTP MCP contract suite (requires TEST_DATABASE_URL)
```

## Library Notes

- `@modelcontextprotocol/server` v2.6: stateless Streamable HTTP via `createMcpHandler` with `legacy: 'stateless'`. Always populate `expiresAt` in `authInfo`.
- `ai` v7.1: uses `instructions` (not `system`), `isStepCount` (not `stepCountIs`), `inputSchema` on `tool()`, and `totalUsage` / `finish` usage fields.
