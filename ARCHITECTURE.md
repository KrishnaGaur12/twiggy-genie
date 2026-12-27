# Twiggy Genie — Architecture

Twiggy Genie is a **modular monolith** built on Next.js 16 (App Router), PostgreSQL (Neon), MCP v2 (`@modelcontextprotocol/server`), Better Auth, and Vercel AI SDK 7 (`ai` + `@ai-sdk/google` + `@ai-sdk/mcp`).

## High-Level Diagram

```text
 External MCP clients (Cursor / Claude Desktop / Inspector / graders)
              │  Authorization: Bearer twg_...
              ▼
      ┌───────────────┐   Bearer (5-min ephemeral)   ┌─────────────────────┐
      │     /mcp      │ ◄─────────────────────────── │  /api/chat (Genie)  │
      └───────┬───────┘                              │  packages/agent     │
              │                                      └──────────┬──────────┘
              │                                                 │
              │       ┌────────────────────┐                    │ REST / SSE for UI
              └─────► │   packages/core    │ ◄──────────────────┘ (cart, profile,
                      │  pure domain logic │                       order SSE, tokens)
                      └─────────┬──────────┘
                                ▼
                        PostgreSQL (Neon)
```

### Why a modular monolith?
- **One deploy, one URL, one database**: zero cross-service auth overhead and atomic PostgreSQL transactions across carts, confirmations, and orders.
- **Package boundaries enforce discipline**:
  - `packages/core` owns every safety rule, policy check, ETA calculation, cart mutation, confirmation flow, and order lifecycle simulation.
  - `packages/mcp` exposes the 10 contract tools over stateless Streamable HTTP and calls `core` + `db`.
  - `packages/agent` connects to `/mcp` over real HTTP using a short-lived bearer token — it never imports `core` or `db` directly. Every chat exercises the exact graded MCP surface.
  - `apps/web` hosts the UI (`/` Genie chat, `/account` signup/preferences/tokens/history), REST routes, SSE tracker, and `/mcp` endpoint.

## Governing Safety Rule

> **Every safety rule lives in the domain layer below MCP. Genie adds a second layer; it is never the only one.**

Hidden graders connect directly to `/mcp`, not to Genie. Therefore:
1. **`evaluateDish()` (`packages/core/src/policy.ts`) is the single source of truth** for city delivery area, `is_open`, diet (`veg`, `jain`, `eggetarian`, `nonveg`), known allergens (with English + Hinglish synonyms and `"nuts"` → `peanut` + `tree_nut`), and unverified allergens (substring match + preview warning).
2. Search, menu, add-to-cart, update-cart, preview, and place all call `evaluateDish()`.
3. **No MCP tool accepts a `user_id`, `diet`, or delivery `address`.** Identity and delivery profile come strictly from the verified bearer token record in PostgreSQL.

## Confirmation Flow Sequence

```mermaid
sequenceDiagram
  participant User
  participant Host as /api/chat (Host Code)
  participant Model as Gemini (No place_order tool)
  participant MCP as /mcp
  participant DB as PostgreSQL

  User->>Host: "Order one spicy veg dosa under ₹300"
  Host->>Model: Tools (search, menu, cart, preview, ask_user)
  Model->>MCP: search_restaurants -> add_to_cart -> preview_order
  MCP->>DB: Revalidate cart + create hashed confirmation (stage 1, 10m TTL)
  MCP-->>Host: confirmation_id + structured preview
  Host->>Host: Encrypt confirmation_id (AES-256-GCM bound to user_id)
  Host-->>User: Preview card (no confirmation_id leaked)

  User->>Host: "yes" (or clicks Confirm)
  Host->>Host: isAffirmative() whole-message check
  Host->>MCP: place_order(confirmation_id)
  MCP->>DB: Lock row FOR UPDATE, re-check cart version & policy
  alt total > ₹2,000 or > default_budget (stage 1)
    MCP-->>Host: second_confirmation_required + new confirmation_id
    Host-->>User: Show second confirmation card & wait
  else approved & valid
    MCP->>DB: Insert order + UNIQUE(confirmation_id), mark cart ordered
    MCP-->>Host: placed + order snapshot
    Host-->>User: Order confirmed + start SSE tracking
  end
```

## Guardrail Layers

| Layer | Threat | Mechanism |
|---|---|---|
| Channel removal | Dataset prompt injections in restaurant descriptions (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`) | Raw descriptions never leave the server; clients receive structured fields only. |
| Capability removal | Forged addresses, skipped confirmations, forced closed-restaurant orders | No address/override/user parameters exist on any MCP tool; `is_open` is structured. |
| Host-enforced approval | Compromised or eager LLM placing an order without user consent | `place_order` is excluded from the model's tool list; only host code invokes it on exact whole-message `isAffirmative()`. |
| Encrypted pending state | Confirmation leakage or cross-user replay in `chat_state` | `confirmation_id` is sealed with AES-256-GCM using `user_id` as AAD. |
| Database invariants | Double placement, race conditions, cross-user probing | `UNIQUE(confirmation_id)`, `UNIQUE(cart_id)`, partial unique active cart index, `FOR UPDATE` locks, `user_id` in every `WHERE` returning `NOT_FOUND`. |
| Constraint persistence | Multi-turn constraint drift ("actually under 500" after "under 300") | `mergeConstraints()` only tightens `maxTotal`, `maxEtaMinutes`, `diet`, and `allergens` until an order completes. |

## Order Lifecycle & SSE Tracking

Order status is a **pure function of time** (`statusAt(placedAt, cancelledAt, now, speed)` in `packages/core/src/simulator.ts`), scaled by `SIM_SPEED` (default `1`):

| Status | Elapsed seconds at speed 1 |
|---|---|
| `PLACED` | 0 s |
| `ACCEPTED` | 15 s |
| `PREPARING` | 60 s (cancellation window closes) |
| `OUT_FOR_DELIVERY` | 120 s |
| `DELIVERED` | 210 s |

Because there are no background timers or workers, restarts and serverless cold starts never lose state. `/api/orders/[id]/events` streams updates over SSE by polling PostgreSQL every 2 seconds, closing at terminal states or after 45 seconds so clients auto-reconnect before Vercel's 60-second function limit.

## Known Trade-offs & What Would Change at Scale

- **No independent service scaling**: Acceptable for a single-app deployment; at high throughput, split `/mcp`, SSE tracking, and the LLM agent worker behind a queue.
- **No delivery fee, tax, or packaging charge**: `total = sum(price * quantity)` so explicit `max_total` filters stay predictable against catalogue dish prices.
- **Single-order step-up**: Orders strictly above ₹2,000 require a second confirmation, but split orders are not aggregated across time.
- **External MCP clients**: The server enforces preview, cart version, TTL, and single use, but cannot independently verify human approval inside a third-party client (unlike Genie's host-side gate).
