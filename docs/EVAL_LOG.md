# Catalogue regression log

## Chicken biryani returned four false matches in Delhi

The feasibility check for sample intent 15 expected zero dishes. Search returned four. It combined the word “chicken” from dish names with “biryani” from restaurant names. No open Delhi restaurant in the supplied catalogue had a chicken biryani dish.

Search now requires the query terms to occur together in the dish name or together in the restaurant and cuisine fields. Tests cover Delhi and Pune and keep checks for the other 15 impossible exact requests. These are catalogue checks. End-to-end agent scoring is pending.

## Milestone 3 • JSON-RPC contract

The initial raw HTTP check called response.json() on an event stream and failed before reading initialize. Both official clients already accepted the exchange. The raw reader now decodes either a JSON body or the data field in a Streamable HTTP response and checks the JSON-RPC result.

A separate malformed call produced plain SDK validation text, while domain errors returned stable structured codes. The server now publishes the Zod schema and validates the payload inside the tool callback before dispatch. The regression test sends a forged user_id, checks VALIDATION and verifies the cart stayed empty.
