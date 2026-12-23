# Catalogue regression log

## Chicken biryani returned four false matches in Delhi

The feasibility check for sample intent 15 expected zero dishes. Search returned four. It combined the word “chicken” from dish names with “biryani” from restaurant names. No open Delhi restaurant in the supplied catalogue had a chicken biryani dish.

Search now requires the query terms to occur together in the dish name or together in the restaurant and cuisine fields. Tests cover Delhi and Pune and keep checks for the other 15 impossible exact requests. These are catalogue checks. End-to-end agent scoring is pending.
