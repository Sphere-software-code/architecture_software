# Architecture software

Project management for architecture and interior projects: site survey, measurements, vendors,
drawings, BOQ and an order-of-work task plan. Postgres-first: the rules live in the database.

No UI yet. Status: Phase 1 (schema + docs), Phase 2 (order-of-work rules) and Phase 3 (getting data in) done.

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

## Getting data in

Three ways, all going through the same checks (`scripts/lib/intake.ts`) and all recorded in `intake_batch`,
so every row can be traced to where it came from (`intake_batch_id` on spaces, site visits, measurements,
observations and vendors). Lengths can be typed as `14'6"`, `14' 6"`, `14'-6"`, `4420`, `4420mm` or `4.42m`
(a bare number is mm); the text as typed is kept next to the mm value. Room sizes given for a space are also
saved as `room` measurements of the site visit.

Add `--by <person id or email>` to any of them to record who did it, and `--test` to work on the test database.

**1. Form, one entry at a time**

```sh
npm run form -- --project SPH-1
npm run form -- --project SPH-1 --practice     # try it out: nothing is kept
```
It asks for the site visit (an existing one, or date + purpose for a new one), then loops:
`s` space, `m` measurement, `o` observation, `l` list, `q` quit. Each field is checked as you type it
(choices accept a unique start: `bed` → `bedroom`), and each entry is saved when complete.

**2. Excel**

```sh
npm run excel-template                         # writes templates/intake-template.xlsx
npm run import-excel -- filled.xlsx --project SPH-1 --visit-date 2026-12-16 --check   # check + preview only
npm run import-excel -- filled.xlsx --project SPH-1 --visit-date 2026-12-16
```
Sheets: `spaces`, `measurements`, `observations`, `vendors` (one row per vendor and trade, with Y/N for design,
supply, install, maintain), with dropdowns from the database's own allowed values. The importer lists every
problem by sheet and row and writes nothing until there are none and you say yes. Use `--visit <id>` to add
to an existing site visit instead of creating one. A vendors-only file needs no `--project`.

**3. Paste and parse with Claude**

```sh
npm run paste -- --project SPH-1                     # paste notes, end with a line holding just a dot
npm run paste -- --project SPH-1 --file notes.txt
```
Needs `ANTHROPIC_API_KEY` in `.env` (model `claude-opus-5-5`; set `PASTE_MODEL` to change it). The notes are saved
in `intake_batch` first, whatever happens next. Claude finds the rooms, measurements and observations and copies
every length exactly as written; the conversion to mm is done by the same parser as the other two methods, so
the arithmetic is never the model's. You get a preview (mm, back to feet-inches, and the text as typed) plus a
list of the assumptions Claude made, and nothing is written until you say yes. Saying no leaves the batch
`rejected` with the notes kept. `--from-json parsed.json` skips Claude and uses a saved parse.

To compare the methods afterwards:

```sql
SELECT method, status, count(*) FROM intake_batch GROUP BY 1, 2 ORDER BY 1, 2;
```
