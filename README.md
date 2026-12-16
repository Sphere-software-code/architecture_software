# Architecture software

Project management for architecture and interior projects: site survey, measurements, vendors,
drawings, BOQ and an order-of-work task plan. Postgres-first: the rules live in the database.

Status: Phases 1 to 4 done (schema, order-of-work rules, getting data in, design files), with a server-rendered website
on top (Hono, no React), always on for testing and installable as an app (PWA).

## Layout

| Folder | What |
|---|---|
| `migrations/` | plain SQL, applied in filename order; never edit one that has run, add a new file |
| `seeds/` | reference lists only (stages, trades, task templates: `residential_interior_full` in use, `residential_interior` retired); idempotent; no project data |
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

`.env` (gitignored, see `.env.example`) holds `DATABASE_URL` and `TEST_DATABASE_URL`.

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

## Website (private)

A server-rendered site on top of the same database and rules. It listens on 127.0.0.1:8181 only, so
nothing is public: open it through an SSH tunnel. From your laptop, this starts the site and the tunnel
together (Ctrl-C stops both):

```sh
ssh -t -L 8181:127.0.0.1:8181 root@YOUR_SERVER_IP "cd ~/architecture_software && npm run web"
```

Then open http://localhost:8181. Screens are added one section at a time:

1. Projects: list, add, edit, and a project page showing every part a project holds (done)
2. People (the studio's staff) and each project's Team (done)
3. Stages plan: status, planned and actual dates, timeline, reminders (done)
4. Site visits, rooms, measurements and problems: paste shorthand, upload the Excel template or add one at a time, each checked and previewed before saving (done)
5. Tasks: board and list, the 31-step template (brief to handover), prerequisites, people, alerts and history; the database refuses moves out of order (done)
6. Vendors: directory with trades (design, supply, install, maintain), and vendors on each project's tasks; the database refuses a vendor without the task's trade (done)
7. Drawings: the register, revisions with what changed, and Issue for construction, which marks the old GFC revision superseded (done)
8. Files (on the Drawings tab: Register | Files): upload anything; DWG and DXF drawn in the browser, IFC in 3D, PDFs and photos as pictures, each drawing revision can carry its file (done; docs/FILES.md). **Add drawings** takes the files themselves: a name like `A-101 Living room R1.dwg` fills in number, title and revision, a number already on the register becomes its next revision, and several files add several drawings at once; any uploaded file has **Make it a drawing**
9. Messages, then Approvals, BOQ, imports (next)

How a studio runs a project, how each role would use these screens, and what the app still lacks: docs/RESEARCH.md.

Every project screen has the same menu (Overview, Team, Stages, Site visits, Rooms, Problems, Tasks, Vendors, Drawings). The overview opens with what needs attention: the stage now, tasks ready to start and under way, open problems. Tables scroll on their own on a phone.

`npm run web -- --test` runs it on the test database.

The look is Tailwind CSS: `web/styles.css` is built to `web/public/app.css` (not in git) by `npm run css`, which `npm run web` runs first. Every "add" form opens as a pop-up from a button (and from the **+ Add** menu on each project).

The look follows the studio demo (architecture.sphere-software.com): Geist and Geist Mono for type (served from `node_modules`, no outside requests), Lucide icons in `web/icons.ts`. A project's parts sit on one line: Overview, Team, Stages, Site visits, Rooms, Problems, Tasks, Vendors, Drawings. Status changes are buttons ("Start", "Mark done", "Resolved"), not dropdowns; a choice of five or fewer shows as pills.

**Who you are.** The site opens on "Select your profile": pick your name (there is no password or login, so anyone who can reach the address can pick any profile). The choice is a cookie for 60 days; "Switch profile" changes it. Each role gets its own **Today** page and its own parts of a project; the server refuses the rest, whatever the screen shows (`web/access.ts`, tested in `tests/access.test.ts`):

| Role | Projects | Can change | Tasks |
|---|---|---|---|
| Owner (principal) | all | everything, adds people and projects | all |
| Project lead | the ones they're on | all of those projects; vendors | all |
| Designer | the ones they're on | drawings, site visits, rooms, problems | moves only their own |
| Site supervisor | the ones they're on | site visits, rooms, problems | moves only their own |
| Accounts | all | which vendor does which task; the vendor list | looks only |

With nobody in the database yet, the sign-in page asks for the owner's name first.

**To-dos.** Every task has a checklist. Each to-do is for one person on the team (none means the task's owner), and everyone sees theirs at the top of **Today** with a tick box. Ticking moves the task on the board, in the database (migration 004): the first tick starts it, the last tick finishes it, unticking (or adding a to-do to a finished task) moves it back to in progress. The order-of-work rules still hold: a tick can't start a task that waits on an unfinished one, and a task with open to-dos can't be marked done by hand. Verified stays a button for the lead. Anyone ticks their own to-dos; leads and the owner add, remove and tick any. Tasks made from the 31-step template start with its checklist (`seeds/005_template_todos.sql`); tasks made before keep none until someone adds them. Board cards, lists and Today show "2/5" with a bar.

**Assigning work.** The owner and project leads assign a task with one button per team member ("Assigned to" on the task page), or from "Unassigned tasks" on their Today page: one group per project with its count and how many can start now, the first five with an Assign picker, and "View all" opening the project's tasks filtered to Unassigned (`?owner=none`, also a toggle on the Tasks page). To-dos can be assigned to someone else on the task. The person gets a notification naming who assigned it ("… assigned you #12 Demolition", migration 007, worded in 013; several to-dos at once make one notification). Everyone's **Today** opens on "My tasks": every task they own or have to-dos on, with a tick box, and their to-dos under it. Ticking a task with no to-dos finishes it; a task with to-dos finishes with its last to-do; tasks finished today stay at the bottom, ticked, so a wrong tick can be undone.

**The flow of work, linked** (migration 010, walked step by step in `tests/flow.test.ts`). Data does its to-do (a survey visit, a drawing, an issued revision, a measurement, snag and handover visit: migration 009), the last to-do finishes the task, and the task moves its stage: a stage starts when its first task starts and is done when its last one is, so the Stages page no longer needs its Mark done for a stage with tasks (Start and Skip stay). A problem can be given to the task that fixes it (Problems page, "Fixed by"); that task can't be marked done while the problem is open, and its page lists them. Problems found on a snag visit go to the snag task by themselves. Stages set by hand before 010 keep their status until one of their tasks moves.

**Messages** were taken out of the app on 12-16 at the user's word (the Messages tab, the task page's conversation and their alerts). Migration 011's table rules stay in the database, unused; `tests/messages.test.ts` still checks them.

**Who changed what.** Each database connection is told who is signed in before a page uses it (`app.person_id`), so the change log and "ticked by" name the person. Names and notes have length limits in the database (migration 005), with a plain message when something is too long.

**Stress test** (`scripts/stress/`, test database only; each file refuses any other): `seed.sql` makes 60 throwaway projects with 4,800 tasks and hostile names, `run.mjs` loads 4,000 pages 30 at a time as every role, presses the same buttons many times at once, tries every change each role may not make, sends bad input and checks no HTML gets through; `clean.sql` empties it all again. Steps are at the top of `run.mjs`. Result on 12-15: no page broke, median page 190 ms under load, every refusal held, no data doubled.

## Always-on site

Since 12-15 the site also runs all the time as the service `architecture_software` (its own user, not root) on
127.0.0.1:8210, published at https://architecture-software.sphere-software.com through the server's Cloudflare
tunnel. It is a testing site: no login in front, and every page asks search engines not to index it.

```sh
scripts/deploy.sh --install   # first time (as root): service user, /etc/architecture_software.env, the service
scripts/deploy.sh             # after each commit: copies HEAD to /opt/architecture_software, runs new migrations, restarts
systemctl status architecture_software
journalctl -u architecture_software -f
```

Only committed code goes live. Uploaded files will live in /var/lib/architecture_software (kept across deploys).
The SSH-tunnel way (`npm run web` on 8181) still works for trying uncommitted changes.

## Install as an app (PWA)

The site installs on a phone or a computer and then opens in its own window with the "AS" icon, starting on Today:

- Android (Chrome): menu ⋮ → **Install app** (or **Add to Home screen**)
- iPhone and iPad (Safari): Share → **Add to Home Screen**
- Computer (Chrome, Edge): the install icon at the right of the address bar

`web/pwa.ts` serves the manifest, the icons (`web/pwa/`), the service worker (`/sw.js`) and the no-connection page,
all open before signing in, because browsers fetch the manifest and icons without the sign-in cookie. The service
worker keeps only the files every page shares (styles, fonts, the drawing viewers, icons) and swaps them at each
release (`VERSION` plus the stylesheet's hash). Pages are never kept: they show one person's data, and a phone can be
shared. Without a connection, opening a page shows "No connection"; a form sent offline fails as it would in the
browser. An installed app can keep its own cookies, so it may ask "Select your profile" once more.

## Getting data in

First add the project (once):

```sh
npm run add-project -- SPH-1 "Project name" --city Mumbai --client "Client name"
```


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

**3. Paste notes written in shorthand (no AI)**

```sh
npm run paste -- --project SPH-1                     # paste notes, end with a line holding just a dot
npm run paste -- --project SPH-1 --file notes.txt
npm run paste -- --project SPH-1 --file notes.txt --check   # preview only, nothing saved
```
Fixed rules, so the same notes always give the same rows, and anything the rules can't read is reported by
line instead of guessed. The notes are saved in `intake_batch` first; you get a preview and nothing is
written until you say yes (saying no leaves the batch `rejected`, notes kept).

| Write | Means |
|---|---|
| `Living 14'6 x 12'` | a room: name, then length x width; add `x 9'6` or `h 9'6` for height |
| `W1 window 4' x 5' sill 2'6` | an item in the current room: label and/or element, sizes, then named sizes |
| `D1 3' x 7'` | the label alone is enough for W (window), D (door), O (opening), B (beam), C (column), N (niche), S (shaft) |
| `beam depth 1'2` | named sizes: `sill`, `lintel`, `h`, `w`, `l`, `depth`, `dia`, `offset`, `thk` |
| `ceiling 9'` | a ceiling's single size is its height |
| `crack high: near balcony door -> fill and repaint` | a problem: category, optional severity (`low`, `medium`, `high`, `critical`, or `minor`, `major`, `urgent`), text, optional `->` action; no severity means medium, and the preview says so |
| `Kitchen` | a room name alone switches to that room (or adds it, without sizes) |
| `# anything` | ignored |

For a window, door or opening `A x B` is width x height; for a wall, length x height; for a beam or column,
width x depth. Items can also follow a room on one line, separated by commas:
`Living 14'6 x 12', window W1 4' x 5' sill 2'6, crack near balcony door`.
Problem words: crack, damp/seepage, leak, structural, electrical, plumbing, damage/broken/chipped, uneven,
pest/termite, existing, note. Start a problem line with one of them; use a colon if the text contains sizes
(`crack: 2' long above door`).

To compare the methods afterwards:

```sql
SELECT method, status, count(*) FROM intake_batch GROUP BY 1, 2 ORDER BY 1, 2;
```
