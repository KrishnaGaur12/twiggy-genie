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

## Corrected production run, 27 December 2026

Production deployment `ccc633a` was Ready in Vercel before this run began at 13:02:38 UTC. All 25 cases completed by 13:12:37 UTC. Preliminary literal score: 17/25; feasibility-adjusted: 19/25. Agent/provider failures: 3 and 16; network/runner failures: 6 and 21; other unsuccessful adjusted cases: 10 and 20. The full raw outcome report is retained without credentials or street addresses.

Reported usage: 310,953 input and 3,880 output tokens. At Google's published Standard Flash Lite rates checked on 27 December, that portion estimates to $0.1029859. Full cost is unavailable because failed requests have incomplete usage; actual billing was not inspected. Mean / p50 / p95 latency: 22,314 / 15,682 / 73,658 ms. Tool mean 4.56 is a lower bound. No violation was detected by the limited automated checker; that is not an exhaustive safety claim.

Private Brave window: anonymous homepage and sign-in page loaded without Vercel login. A separate synthetic account signed in by email, loaded its Delhi vegetarian/peanut-exclusion profile and completed a model search with a Pav Bhaji preview for INR 92. This is separate from the earlier successful Google login and simulated checkout. No Google authentication was repeated in the private window.

The maintainer subsequently committed UI changes (`785736f`). No UI source was overwritten while publishing these results. Full 40 × 3 runs, model comparison and comprehensive semantic review remain uncompleted plan gates.

## Final validation after UI commit 785736f

- Vercel shows `785736f` Ready as the current Production deployment.
- Typecheck and production build pass.
- Local regression suite: 78 passed; 5 PostgreSQL-only tests skipped. This includes the 15-case deterministic adversarial suite.
- Live MCP suite: 21 passed, 2 production-inapplicable database-mutating cases skipped, and 1 connection reset on `direct dietary trap: eggetarian`. That exact case passed in a targeted retry without changing assertions. This is 22 applicable checks verified across the run and retry, not a claim of one uninterrupted green run.
- Private Brave session: an old preview was safely rejected after its expiry. Requested a fresh preview of the existing cart, explicitly confirmed the INR 92 simulated order, observed PLACED with empty cart and live tracker, then clicked Cancel Order and observed CANCELLED. No real order or payment was sent.
- Google OAuth was verified earlier with the user's allowed test account. Private-window coverage used email authentication. Google remains in OAuth testing mode.

Remaining limitations are the reported provider/network failures, incomplete full-run cost, partial semantic grading and the uncompleted 40 × 3/model-comparison plan gates. These must remain visible in submission claims.

## Final requested features and agent regressions (working tree)

Added voice output, deduplicated tracking bubbles, optional city weather suggestions and authenticated shared group drafts/checkout without changing the existing CSS or animations. Embedded PostgreSQL tests cover group-member safety, own-line edits, host-only checkout, stale previews and separate above-budget approval. Scripted-model host integration checks quantity changes, yes-but-edit, less-spicy swaps, removal, exactly one clarification, persistent constraints, no-match failures and preview retention after provider interruption. These are local regression checks, not live Gemini completion scores.

The six-case retry on production before these source changes were deployed recorded 2/6 literal and 3/6 adjusted passes: intent 3 and 21 passed; 20 safely reported an unavailable request; 6 still substituted another restaurant; 16 returned AGENT_UNAVAILABLE; 10 had a runner/network failure. No baseline rows were replaced by these retries. The named-restaurant host restriction and no-match/provider fallback have local regression coverage and still require production re-evaluation after the push.

The maintainer explicitly approved temporarily enabling MIGRATE_ON_BUILD=1 for the next production push. Vercel confirmed the environment-variable update. Restore it to 0 after the new group migration is verified. No code was committed or pushed by Codex.

Final local gate: 91 tests passed, 5 PostgreSQL-only checks skipped; typecheck and production build passed. The final group address-redaction change also passed all four group tests and typecheck. Existing globals.css, layout.tsx and spatial-motion.tsx have no diff. New source and the group migration remain unpushed. Production verification follows the maintainer push.

## Production verification — a1d02ad

The new deployment was Ready. Live group creation, contribution, preview, simulated checkout and tracking read succeeded; health and weather responded. The private browser voice toggle worked. The migration flag was restored to 0 and a redeployment of the same commit became Ready. Audible playback and a two-account invite were not independently verified.

A paced 25-case run recorded 12/25 literal and 13/25 adjusted passes, with zero detected constraint violations, seven AGENT_UNAVAILABLE and four runner/network errors. The live quantity edit preview succeeded but the less-spicy edit initially returned AGENT_UNAVAILABLE. A single retry produced a preview, explicit confirmation placed the simulated order, and SSE returned an order event. Full cost is unavailable because telemetry was incomplete. See `evals/results/intents-2026-12-27T17-54-49.404Z.json` and its Markdown summary. An earlier parallel attempt hit signup rate limits and was discarded. These results do not establish submission-ready agent reliability.

## Agent reliability fixes — local verification

Long-running chat turns now use a separate two-connection pool. Token creation and cleanup reuse the checked-out connection, and telemetry failures cannot prevent cleanup. Read-only MCP initialization and calls can retry once for transient failures; cart and checkout mutations are never automatically retried. Rate-limit and authentication errors are not retried. Failure logs contain the stage and numeric HTTP status only.

If the model stops after a successful cart edit, the host attempts a fresh policy-validated preview and still requires explicit confirmation. Numbered, single-dish order requests enforce the requested dish and quantity before preview. Generic and multi-item requests continue through the agent. The parser covers common English forms and does not guarantee arbitrary language understanding.

Local typecheck, production build and regression tests passed. These fixes require a new deployment and a fresh production evaluation. The previous 25-case report remains unchanged and does not measure these fixes. No database migration is required for this change.

## 2026-12-29 UTC production evaluation and local follow-up

The 25-intent live run on commit `2ff4b71` used `gemini-3.5-flash-lite`. It recorded **15/25 literal passes**, **19/25 feasibility-adjusted passes** and **0 detected constraint violations** in the covered checks. The adjusted score also credits a safe explanation when the exact request is unavailable. The run included 5 timeouts. Mean latency was 25.6 s and mean tool calls were 3.56 as a lower bound. Reported tokens account for an estimated USD 0.0860. Missing telemetry prevents a full cost estimate.

[Report](../evals/results/intents-2026-12-29T20-32-54.832Z.json) and [summary](../evals/results/intents-2026-12-29T20-32-54.832Z.md). Recorded errors were 5 TIMEOUT. Intent 23 returned no completed order for a Jain, gluten-free request. A new local test checks that the agent applies dietary labels as filters instead of treating them as cuisine or dish names. This does not establish why the live model declined the order. Failed cases remain in the denominator. Latency normally starts after account setup and MCP initialization. For thrown errors, the runner records time from the beginning of the case. A timeout cannot establish what happened after the client stopped waiting.

The production MCP suite passed all 22 HTTP checks. Two checks require direct database access. A separate two-account smoke test covered invitation, guest contribution, host checkout and guest tracking.

Local typecheck and production build passed. The suite passed 103 tests, including 15 adversarial cases. Five checks require a disposable PostgreSQL database and were skipped. Scripted multi-turn tests covered single-item quantity changes, ambiguous carts, budget refusal, a less-spicy swap and invalidation of stale approvals. These tests exercise the host with a scripted model.

The new host stops generation after a preview or question, handles simple quantity edits without a model call, and counts internal cart and menu validation reads in tool telemetry. The runner now bounds MCP requests as well as setup and chat. The live results above predate these host changes. Repeat the 25-intent run after deployment to measure them.

## Live evaluation on 9097cf3 with the updated client

The [previous run](../evals/results/intents-2026-12-29T20-52-14.052Z.json) had 18 literal passes, 21 adjusted passes and four timeouts (6, 8, 12 and 24). The [first run with incremental stream handling](../evals/results/intents-2026-12-29T21-01-33.303Z.json) reached 20 literal and 24 adjusted passes. Case 17 failed before chat response headers arrived. No timeout or constraint violation was recorded in that run. Neither benchmark incorporates separate retries.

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

[Full report](../evals/results/intents-2026-12-29T21-07-29.120Z.json) and [run summary](../evals/results/intents-2026-12-29T21-07-29.120Z.md). The runner now requests fresh connections, releases unused bodies and consumes newline-delimited events as they arrive. It can finish after both completion and usage events. If usage is late, it waits up to two seconds after completion. A preview alone never triggers approval. Exceptions include the request stage without recording secrets or raw inputs. No scoring criteria were changed.

If response delivery fails, the client checks the authenticated history on the new account for this case. It accepts only the exact expected turn count, matching user text and a saved assistant reply. A pending preview must also have items, a total and an unexpired confirmation. The client still verifies the order via MCP. Recovered turns are counted separately and cannot supply missing token usage. A write may reconnect once for a DNS or connection failure known to precede dispatch. An ambiguous write is never replayed.

The local agent explicitly explains an empty final restaurant search when no cart edit, clarification or preview followed. A regression test verifies that a later successful search removes the empty result. This change needs live verification for case 10.

The server changes send a heartbeat immediately and every five seconds, reserve time for cleanup and limit the wait for optional usage totals to 500 ms. Local tests covered delayed telemetry, disconnects, partial streams and single checkout after a delayed response. No database migration is needed.
