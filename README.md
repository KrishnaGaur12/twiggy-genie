# Twiggy Genie

Food ordering over MCP using the India AI Open catalogue. The foundation milestone provides the catalogue, database schema, transactional seed and CI. The web app and ordering tools are pending.

## Run locally

Install Node 22.9+ and pnpm 10.32.1. Run `pnpm install --frozen-lockfile`, `pnpm typecheck` and `pnpm test`. The seed test uses embedded PostgreSQL (PGlite) and needs no account.

For the persistent service, copy `.env.example` to `.env`, set a local database password in POSTGRES_PASSWORD, and set DATABASE_URL to the corresponding PostgreSQL connection string. Run `docker compose up -d` followed by `pnpm seed`. A successful seed reports 120 restaurants and 3,000 dishes. Re-running updates the original IDs. CI repeats the seed on PostgreSQL 17.

## AI usage

Codex implemented and tested the foundation using the supplied implementation plan and dataset.
