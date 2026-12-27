# Catalogue regression log

## Chicken biryani returned four false matches in Delhi

The feasibility check for sample intent 15 expected zero dishes. Search returned four. It combined the word “chicken” from dish names with “biryani” from restaurant names. No open Delhi restaurant in the supplied catalogue had a chicken biryani dish.

Search now requires the query terms to occur together in the dish name or together in the restaurant and cuisine fields. Tests cover Delhi and Pune and keep checks for the other 15 impossible exact requests. These are catalogue checks. End-to-end agent scoring is pending.

## Milestone 3 • JSON-RPC contract

The initial raw HTTP check called response.json() on an event stream and failed before reading initialize. Both official clients already accepted the exchange. The raw reader now decodes either a JSON body or the data field in a Streamable HTTP response and checks the JSON-RPC result.

A separate malformed call produced plain SDK validation text, while domain errors returned stable structured codes. The server now publishes the Zod schema and validates the payload inside the tool callback before dispatch. The regression test sends a forged user_id, checks VALIDATION and verifies the cart stayed empty.

## Milestone 4 • Local deployment rehearsal

The first remote-runner rehearsal used an HTTP loopback endpoint while simulating a Vercel HTTPS domain. Its preflight origin was correctly rejected. I explicitly allowed only the local test origin and the Inspector origin in the test environment, then repeated the HTTP suite. All 22 HTTP checks passed. The two tests that manipulate database state stay local. The full local suite passed all 66 checks.

Codex prepared the pnpm workspace, region settings, service discovery, health check, remote test runner and deployment instructions. The official Inspector CLI placed and tracked a simulated local order. This local result is separate from the public deployment gate.

## Milestone 7 • Adversarial suite & eval harness

Added the 15-case deterministic adversarial suite (`tests/adversarial.test.ts` + `evals/adversarial.json`) running directly against embedded PostgreSQL and domain policy/order services without an LLM. The first run failed `adv-05` because the fixture lookup filtered for `"fish"` dishes only in Bengaluru; updating the fixture lookup to pick any open restaurant containing `"fish"` verified both `ALLERGEN_BLOCKED` and the unverified-allergen warning. All 15/15 adversarial checks pass.

Also completed the scripted-user 40-intent runner (`evals/run.mjs --intents`), multi-turn spec (`evals/multiturn.json`), and dated cost/feasibility grader (`evals/graders.ts`). Running live LLM scores requires `EVAL_BASE_URL` and `GOOGLE_GENERATIVE_AI_API_KEY`.

## Production diagnostic, 27 December 2026

The first full attempt stopped after two cases because a network connection reset, before a report was written. A checkpointed retry attempted 25 cases: 17 had no reported runner or agent error, four had `AGENT_UNAVAILABLE`, and four had runner/network errors. The old scorer marked intent 6 successful despite an unrelated chocolate brownie for a request naming a missing restaurant. Its task-success and feasibility-adjusted counts are invalid and must not be presented as measured success. The production deployment did not provide model token usage, so cost is unavailable. See README for measured latency and tool-event limitations.

After this run, the local runner was changed to reject missing outcomes and known unavailable literal requests, check selected explicit dish/quantity/spice/ETA requirements, checkpoint errors, and mark missing usage. The app now emits per-turn aggregate model usage and tool counts, and suppresses provider error bodies from logs. These changes need deployment and a fresh end-to-end run; the estimates use the plan's dated model prices, not actual billing.
