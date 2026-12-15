# Architecture software

Project management for architecture and interior projects: site survey, measurements, vendors,
drawings, BOQ and an order-of-work task plan. Postgres-first: the rules live in the database.

No UI yet. Status: Phase 1 (schema + docs) and Phase 2 (order-of-work rules) done.

## Layout

| Folder | What |
|---|---|
| `migrations/` | plain SQL, applied in filename order; never edit one that has run, add a new file |
| `seeds/` | reference lists only (stages, trades, the `residential_interior` task templates); idempotent; no project data |
| `scripts/` | Node + TypeScript (run directly by Node 24, no build step) |
| `tests/` | `node:test` tests; every test runs in a transaction that is rolled back |
| `docs/` | [SCHEMA.md](docs/SCHEMA.md) (every table and field), [ER.md](docs/ER.md) (Mermaid diagram) |

## Run it

Needs Node 24+ and Postgres 16.

```sh
npm install
./scripts/setup-db.sh     # once: creates role architecture_software, databases architecture_software + architecture_software_test, writes .env
npm run db:setup          # apply migrations + load reference lists into architecture_software
npm test                  # migrate + seed architecture_software_test, then run the tests (all rolled back)
npm run typecheck
```

`.env` (gitignored, see `.env.example`) holds `DATABASE_URL`, `TEST_DATABASE_URL` and, from Phase 3,
`ANTHROPIC_API_KEY`.

## Look at the data

```sh
set -a; . ./.env; set +a
psql "$DATABASE_URL"
```

Then for example `\dt`, `\d+ measurement`, `SELECT * FROM stage ORDER BY sort_order;`,
`SELECT * FROM vendor_capability;`.

To record who made a change in the activity log, start your transaction with
`BEGIN; SET LOCAL app.person_id = '1';`.

The rules the database enforces, and the task template set, are listed at the end of
[SCHEMA.md](docs/SCHEMA.md#rules-enforced-in-the-database).
