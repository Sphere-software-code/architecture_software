# Schema

Postgres 16. The schema lives in `migrations/` (plain SQL, applied in order by `npm run migrate`).
Reference lists live in `seeds/`. The ER diagram is in [ER.md](ER.md).

## Conventions

| Rule | Why |
|---|---|
| `bigint GENERATED ALWAYS AS IDENTITY` ids | Plain, fast, never runs out; the database hands them out. |
| Statuses are `text` + `CHECK (... IN (...))` | Adding a value is one `ALTER TABLE ... DROP/ADD CONSTRAINT`, with no enum-type changes. |
| Lengths in whole **millimetres** (`integer`) | One unit everywhere; feet-inches are converted on the way in and the typed text is kept in `raw_text`. |
| Money is `numeric(14,2)`, currency on the project (default `INR`) | No floating-point rounding in totals. |
| Every project-scoped table has `project_id` and `UNIQUE (project_id, id)` | Other project rows point at it with a **composite FK** `(project_id, x_id)`, so a row can never be linked to another project's room, task, drawing or file. |
| `created_at` everywhere, `updated_at` (set by a trigger) on rows that get edited | Basic history; the full history of task status changes goes to `activity_log`. |
| `intake_batch_id` on rows that can be imported | Every imported row can be traced back to the raw text or file it came from. |
| Who did something: `SET LOCAL app.person_id = '<id>'` inside the transaction | Lets triggers record the actor without an app server.  |

The "same project" composite keys (rule 1) are built into the tables, and the order-of-work rules
are triggers and functions in `migrations/002_order_of_work_rules.sql`: see [Rules](#rules-enforced-in-the-database) at the end.

---

## People

### person
Studio staff: the people who use the system and get notifications.

| Field | Notes |
|---|---|
| full_name | |
| role | `principal`, `project_lead`, `designer`, `site_supervisor`, `accounts`: their job at the studio |
| email | unique (case-insensitive) when given |
| phone | |
| is_active | false once someone leaves; rows are never deleted so history stays readable |

### client
Who the project is for: a family or a company.

| Field | Notes |
|---|---|
| name, client_type | `individual` or `company` |
| contact_person, email, phone, billing_address | |
| gstin | Indian GST number, for invoices to companies |

## Reference lists (seeded)

### trade
The kinds of work: civil, electrical, plumbing, AC/HVAC, waterproofing, tiling, false ceiling,
carpentry, modular kitchen, painting, lighting, glass/aluminium, home automation, curtains & blinds, cleaning.
`code` is the stable key used by scripts (`ac_hvac`), `name` is what people read, `sort_order` lists them.

### stage
The ten project stages in order: Brief, Site survey, Concept, Design development, Working drawings,
BOQ & quotes, Vendor appointment, Execution, Snags, Handover.

## Brands, products, vendors

### brand
A manufacturer (Daikin, Mitsubishi Electric, Jaquar, Legrand...). Name is unique, case-insensitive.

### product
A specific model from a brand, so BOQ lines and specs point at the real thing.

| Field | Notes |
|---|---|
| brand_id, model_number | unique together |
| trade_id | which trade it belongs to (a split AC is `ac_hvac`) |
| category | free text: 'split AC', 'wall-hung WC' |
| specs | `jsonb` object of whatever the datasheet says: `{"capacity_tr": 1.5, "star_rating": 5, "refrigerant": "R32"}`. Specs differ per product type, so they are not columns. |
| datasheet_url | |

### vendor
A contractor, supplier or individual tradesperson.

| Field | Notes |
|---|---|
| name, vendor_type | `company` or `individual` (a carpenter working alone) |
| contact_person, phone, whatsapp, email, address, city, gstin | |
| is_active | |
| intake_batch_id | set when the vendor came from an import |

### vendor_trade
Which trades a vendor works in, and **what they actually do** in each. This is how we tell a shop that
only sells AC units from an installer who also designs and services them.

| Field | Notes |
|---|---|
| vendor_id, trade_id | primary key |
| does_design, does_supply, does_install, does_maintain | at least one must be true |

The view **`vendor_capability`** turns these flags into one word per vendor and trade:
`executes` (installs or maintains), `supplies only`, `design only`.

### vendor_brand
A vendor's formal tie to a brand.

| Field | Notes |
|---|---|
| vendor_id, brand_id, relationship | primary key; `authorised_dealer`, `service_partner`, `distributor`. A vendor can be both dealer and service partner of the same brand (two rows). |
| verified_on | when we last saw proof (certificate, the brand's dealer list) |

## Projects

### project

| Field | Notes |
|---|---|
| code | unique short code you choose, e.g. `SPH-26-001` |
| name, client_id | |
| project_type | `residential`, `office`, `retail`, `hospitality`, `other` |
| status | `enquiry`, `active`, `on_hold`, `completed`, `cancelled` |
| site_address, city | |
| carpet_area_sqft | as agreed with the client (the sum of rooms is in `space.area_sqft`) |
| budget_amount, currency | |
| start_date, target_handover_date | |

### project_member
Which studio people work on a project and in what role. **Task owners and task participants must be
members of the project** (composite FK), so a task can't be given to someone who isn't on the job.
Primary key `(project_id, person_id)`: one role per person per project. `left_on` marks someone who moved off.

### project_stage
The project's plan and progress per stage: `status` (`not_started`, `in_progress`, `done`, `skipped`),
`planned_start/end`, `actual_start/end`. One row per project and stage.

## Site survey

### space
A room or area. Dimensions in mm.

| Field | Notes |
|---|---|
| name | as the client calls it ('Living', 'Master bed'); unique within the project |
| space_type | `living`, `dining`, `kitchen`, `bedroom`, `bathroom`, `toilet`, `balcony`, `utility`, `foyer`, `passage`, `study`, `pooja`, `store`, `terrace`, `office`, `cabin`, `meeting`, `reception`, `pantry`, `other` (optional). Lets later rules find e.g. all wet areas. |
| floor_label | 'Ground', '1st' |
| length_mm, width_mm, height_mm | overall room size |
| area_sqft | **generated**: `length_mm × width_mm ÷ 92,903.04`, rounded to 2 places. Right for rectangular rooms only; for an L-shaped room, record it as two spaces or rely on the individual measurements. |

### site_visit
One trip to site. Measurements and observations hang off a visit, so we know when and by whom they were taken.
`purpose`: `survey`, `measurement`, `progress`, `quality_check`, `snag`, `handover`, `other`.
`led_by_person_id`, free-text `attendees`, `notes`.

### measurement
**One row = one number taken on site.** "Window W1 4' x 5', sill 2'6" becomes three rows
(W1 width 1219, W1 height 1524, W1 sill_height 762).

| Field | Notes |
|---|---|
| site_visit_id | composite FK: the visit must be in the same project |
| space_id | composite FK, optional (a shaft or corridor run may not be a room) |
| element_type | `room`, `wall`, `window`, `door`, `opening`, `ceiling`, `floor`, `beam`, `column`, `niche`, `shaft`, `fixture`, `other` |
| element_label | 'W1', 'D2', 'north wall' |
| dimension | `length`, `width`, `height`, `depth`, `sill_height`, `lintel_height`, `diameter`, `offset`, `thickness`, `other` |
| value_mm | the number, converted to whole mm |
| raw_text | **exactly as typed** (`14'6"`, `4420`, `4.42m`), so a conversion mistake can always be checked |
| source | `tape`, `laser`, `app` |

### observation
An existing condition found on site: crack, damp patch, leaking pipe, damaged tiles.

| Field | Notes |
|---|---|
| site_visit_id, space_id | composite FKs |
| category | `crack`, `damp_seepage`, `leak`, `structural`, `electrical`, `plumbing`, `surface_damage`, `uneven_floor`, `pest`, `existing_fixture`, `other` |
| severity | `low`, `medium`, `high`, `critical` |
| description, location_detail, action_needed | |
| status | `open`, `in_progress`, `resolved`, `wont_fix` |
| task_id | composite FK: the task that will fix it, once there is one |

## Files

### file
Any uploaded file. The original is stored untouched; a preview is made from it (Phase 4).

| Field | Notes |
|---|---|
| original_filename | as uploaded |
| storage_key | unique S3-style key of the untouched original, e.g. `originals/p3/2026/12/<sha256>.dwg`; works on local disk now and object storage later |
| sha256 | content hash: proves the file wasn't changed, finds duplicates (indexed, not unique yet; Phase 4 decides whether re-uploading the same file is an error) |
| mime_type, size_bytes | |
| preview_storage_key | key of the generated preview (PNG, SVG, DXF) |
| preview_status | `none`, `pending`, `ready`, `failed`, `not_supported` (SKP, RVT...). `ready` requires a preview key. |
| preview_error | why the preview failed |
| uploaded_by_person_id, intake_batch_id, uploaded_at | |

### observation_file
Photos (or any file) attached to an observation, with an optional caption. Both must be in the same project.

## Drawings

### drawing
A drawing sheet as a lasting thing: `number` ('E-02', unique in the project), `title`,
`discipline` (`architectural`, `interior`, `furniture`, `electrical`, `lighting`, `plumbing`, `hvac`,
`structural`, `false_ceiling`, `other`), optional `space_id`.

### drawing_revision
Each issue of a drawing. `revision_code` ('P1', 'R0', 'R1') is unique per drawing.
`status`: `draft`, `for_review`, `approved`, `issued_for_construction`, `superseded`.
`file_id` points at the file for that revision; `issued_at`, `change_note`, `prepared_by_person_id`.
Only one revision per drawing can be `issued_for_construction` (rule 6).

## BOQ

### boq_item
One line of the bill of quantities.

| Field | Notes |
|---|---|
| line_no | unique in the project |
| space_id | optional, composite FK |
| trade_id | required: every line belongs to a trade, so the BOQ can be split into vendor packages |
| product_id | optional: the exact model |
| description | |
| unit | `nos`, `sqft`, `sqm`, `rft`, `rmt`, `cum`, `kg`, `ltr`, `set`, `point`, `lot`, `lumpsum` |
| qty | `numeric(12,3)` |
| rate | `numeric(14,2)` |
| amount | **generated**: `round(qty × rate, 2)` |

Vendor quotes against BOQ lines are not modelled yet (a `quote` table fits here later).

## Tasks

### task_template_set
A named set of reusable templates: `residential_interior_full` (seeds/004, in use) and `residential_interior`
(seeds/003, retired). `retired_on` (migration 003) marks a set no longer offered for new projects; tasks already
copied from it keep their link, and the database still copies it if asked directly.

### task_template
One reusable step: `step_no` (unique in the set), `name`, `description`, `stage_id`, `trade_id`
(null for the studio's own work like survey and handover), `default_duration_days`.

### task_template_dependency
"Template A needs template B finished first". Both ends must be in the same template set (composite FK
on `(template_set, id)`). No self-dependency, no cycles (rule 3).

### task
A piece of work on one project.

| Field | Notes |
|---|---|
| task_no | human number in the project ('task 5'), unique in the project; left out, it becomes the next number |
| name, description | |
| status | `planned`, `confirmed`, `in_progress`, `done`, `verified`, `cancelled` |
| stage_id, trade_id | the trade decides which vendors may be assigned (rule 4) |
| space_id | optional: a room-specific task |
| owner_person_id | the studio person responsible; must be a project member; gets the "you're unblocked" notification |
| task_template_id | which template it was copied from |
| planned_start/end, actual_start/end, done_at, verified_at | |

### task_dependency
"`task_id` can't start until `depends_on_task_id` is finished". Both tasks must be in the same project
(composite FKs on `(project_id, id)`). No self-dependency, no cycles, and see rule 2.

### task_participant
Who does, checks or approves a task: `role` is `doer`, `checker` or `approver`, and exactly one of
`person_id` (must be a project member) or `vendor_id`. The same person or vendor can't hold the same role
twice on one task. The view **`task_people`** counts doers, checkers and approvers per task, which shows
which steps need more than one person.

## Approvals, messages, notifications

### approval
A request for someone to sign something off: a task, a drawing revision, an observation, a stage, or
nothing specific (`title` says what). At most one subject.

| Field | Notes |
|---|---|
| approver_kind | `person` (studio, then `approver_person_id` is required) or `client` |
| status | `pending`, `approved`, `rejected`, `changes_requested`, `withdrawn` |
| requested_at, decided_at, decision_note | `decided_at` is set exactly when status isn't `pending` |
| notes | when asking: what was sent and how (migration 014) |
| requested_by_person_id, decided_by_person_id | filled from the signed-in person: who asked, who recorded the answer |

Rules (migration 014): an answer is final (ask again for a new round; the newest approval that isn't withdrawn
counts). A task with `task_template.needs_approval` (the client sign-offs, steps 4, 6, 9 and 31 of
`residential_interior_full`), or with any approval asked for it, can be completed only once that newest approval is
approved; ticking its last to-do leaves it in progress, and the approval completes it once approved. A revision asked
about goes Draft → For review, and Approved when approved. The approver (a studio member) is notified when asked;
whoever asked is notified of the answer. `task_approval_problem(task_id)` says why a task is held, or null.

### message
The project thread: anything said about the project, wherever it was said.

| Field | Notes |
|---|---|
| channel | `app`, `whatsapp`, `email`, `call_note` |
| sender_kind | `person`, `client`, `vendor`, `other` (with `sender_person_id` / `sender_vendor_id` / `sender_name`) |
| body, sent_at | |
| task_id, drawing_id, observation_id | optional links, each a composite FK |
| reply_to_id | threads replies |
| intake_batch_id | for pasted WhatsApp chats |

### notification
Something a studio person should look at: `kind` (`task_unblocked`, `approval_requested`,
`approval_decided`, `message`, `system`), `title`, `body`, optional `task_id` / `approval_id`, `read_at`
(null = unread, indexed).

## Intake and history

### intake_batch
**Every import goes through here**, whatever the method, so each imported row can be traced to its source.

| Field | Notes |
|---|---|
| project_id | null for imports that aren't about one project (a vendor list) |
| method | `form`, `excel`, `paste` |
| status | `received` → `parsed` → `reviewed` → `committed`, or `rejected`; `committed_at` / `rejected_at` are required exactly for those statuses |
| raw_text | exactly what was pasted or typed, kept forever |
| source_filename, source_sha256 | for Excel files |
| parsed | the rows the importer or shorthand parser produced |
| errors | row-level validation errors shown before anything is written |
| parser | which importer did the parsing (`import-excel v1`, `shorthand v1`, `form v1`) |

Rows that carry `intake_batch_id`: `vendor`, `space`, `site_visit`, `measurement`, `observation`, `file`, `message`.

### activity_log
Append-only history: `entity_type` + `entity_id` (which row), `action`, `old_value` / `new_value` (jsonb),
`actor_person_id` (from `app.person_id`), `db_user`, `occurred_at`. Every task creation and status change lands here (rule 7).

### schema_migration
Created by `scripts/migrate.ts`: which migration files have run, with a checksum so an applied file can't be quietly edited.

---

## Rules enforced in the database

All in `migrations/002_order_of_work_rules.sql`. Errors are raised with readable messages that name the tasks,
vendors or drawings involved, so a script or UI can show them as they are.

| # | Rule | How |
|---|---|---|
| 1 | A row can only link to rows of its own project (a measurement can't use another project's room; a dependency can't join two projects' tasks) | composite FKs on `(project_id, id)` (in 001) |
| 2 | A task can't move to `confirmed`, `in_progress`, `done` or `verified` while any prerequisite is not `done`, `verified` or `cancelled`. Error: `Task #6 AC first fix ... cannot move to confirmed: waiting on #5 Electrical first fix ... (planned)` | trigger `task_status_gate` |
| 2b | An unfinished prerequisite can't be added to a task that is already past `planned` | trigger `task_dependency_check` |
| 2c | A finished task can't be reopened while a task that depends on it has started (otherwise rule 2 would be quietly broken); add a new task such as a snag fix instead | trigger `task_status_gate` |
| 3 | No dependency cycles, between tasks and between templates; the error spells out the loop | triggers `task_dependency_check`, `task_template_dependency_check` (with a per-project lock so two sessions can't each add half a loop) |
| 4 | A vendor on a task (`task_participant`) must have the task's trade in `vendor_trade`. The same check runs when a task's trade changes, and a vendor's trade can't be removed while they are on an open task of that trade. Tasks with no trade accept any vendor. | triggers `task_participant_vendor_check`, `task_trade_change_check`, `vendor_trade_removal_check` |
| 5 | When a task becomes `done`, `verified` or `cancelled`, every `planned` task it was holding up that now has nothing left to wait on gets a `task_unblocked` notification for its owner; with no owner, the project's current project leads are told | trigger `task_notify_unblocked` |
| 6 | Only one `issued_for_construction` revision per drawing. `SELECT issue_for_construction(<revision id>)` issues a revision and marks the old IFC `superseded` in one step | partial unique index `drawing_revision_one_ifc` + trigger for the message |
| 7 | Every task creation and status change is written to `activity_log`, with the actor from `app.person_id` | triggers `task_log_created`, `task_log_status_change` |
| 8 | `SELECT create_tasks_from_templates(<project id>, 'residential_interior')` copies a template set's steps and prerequisites into a project; numbers continue after existing tasks; refuses to copy the same set twice | function |
| 9 | A stage moves with its tasks (migration 010): it becomes `in_progress` when its first task (not cancelled) starts and `done` when all of them are `done` or `verified`, and goes back to `in_progress` if one reopens or a new one is added. Actual start and end come from the tasks. `skipped` is left alone, and a stage with no tasks or none started is moved by hand | trigger `task_moves_stage`, function `project_stage_follow_tasks` |
| 9b | A stage with open tasks can't be marked `done` by hand. Error: `The Execution stage has 15 tasks still open` | trigger `project_stage_done_gate` |
| 10 | A problem (`observation.task_id`) belongs to the task that fixes it: that task can't become `done` or `verified` while the problem is `open` or `in_progress`, and a finished or cancelled task can't be given an open problem. Error: `Task #30 Snag list & fixes has 2 problems still open` | triggers `task_problems_gate`, `observation_task_check` |
| 10b | A problem saved on a snag visit with no task goes to the project's snag task: the latest open task with a to-do that needs a snag visit | trigger `observation_snag_task` |
| 11 | Messages (migration 011; not used by the app since 12-16): a studio person who writes on a project, or logs what a client or vendor said, must be on its team or see every project (owner, accounts); a message from a client, vendor or anyone else needs `logged_by_person_id`; at most 4,000 characters | trigger `message_check`, function `person_sees_project`, `message_body_length` |
| 11b | The people a message is for (`message_mention`) must be able to see the project, and each gets a `message` alert; a message about a task also alerts its owner; never the writer or logger, and once per person. Deleting a message deletes its alerts | triggers `message_mention_check`, `message_tell_task_owner`, function `message_alert`, `notification.message_id` |
| 12 | A room is a real room: a task, measurement or problem that covers the whole project has no room (`space_id` null), and a stand-in room named "Whole project", "Whole site", "All rooms", "N/A" and the like is refused (migration 012). Screens show an empty room as "—" | check `space_name_is_a_room` |

Also: `task_no` can be left out (next number in the project), and `done_at` / `verified_at` are filled in
when a task reaches those statuses.

**View `task_board`**: one row per task with its trade, stage, owner, `waiting_on` (unfinished prerequisites),
`ready_to_start`, and the people and vendors on it.

### Template set `residential_interior` (seeds/003, retired 2026-12-15)

| Step | Task | Needs |
|---|---|---|
| 1 | Site survey & measurement | |
| 2 | Demolition | 1 |
| 3 | Civil changes (walls, chasing) | 2 |
| 4 | Plumbing first fix (concealed) | 3 |
| 5 | Electrical first fix (conduits, wiring, points, DB) | 3 |
| 6 | AC first fix (copper piping, drain) | 5 |
| 7 | Waterproofing wet areas | 4 |
| 8 | Flooring & wall tiling | 4, 5, 7 |
| 9 | False ceiling | 5, 6 |
| 10 | Carpentry / modular furniture | 5, 8 |
| 11 | Painting | 9, 10 |
| 12 | Electrical final fix (switches, lights) | 11 |
| 13 | AC units install + commissioning | 6, 11 |
| 14 | Sanitary fixtures | 8, 11 |
| 15 | Curtains & blinds | 11 |
| 16 | Deep clean | 12, 13, 14, 15 |
| 17 | Snag list & fixes | 16 |
| 18 | Handover | 17 |

Services go in before ceilings and walls close, then boarding, then finishes. AC depends on electrical
because Daikin's standard install excludes electrical work and the customer must provide the power point / MCB.

### Template set `residential_interior_full` (seeds/004, in use)

| Step | Task | Needs |
|---|---|---|
| 1 | Brief & requirements |  |
| 2 | Site survey & measurement | 1 |
| 3 | Concept: layout options & mood board | 2 |
| 4 | Client sign-off: layout & concept | 3 |
| 5 | 3D views & material selection | 4 |
| 6 | Client sign-off: design & materials | 5 |
| 7 | Working drawings issued (GFC) | 6 |
| 8 | BOQ & vendor quotes | 7 |
| 9 | Client sign-off: BOQ & budget | 8 |
| 10 | Vendor work orders | 9 |
| 11 | Demolition | 10 |
| 12 | Civil changes (walls, chasing, levelling) | 11 |
| 13 | Plumbing first fix (concealed) | 12 |
| 14 | Electrical first fix (conduits, wiring, points, DB) | 12 |
| 15 | AC first fix (copper piping, drain) | 14 |
| 16 | Waterproofing wet areas | 13 |
| 17 | Waterproofing ponding test (24-48 h) | 16 |
| 18 | False ceiling | 14, 15 |
| 19 | Wall putty & primer | 18 |
| 20 | Flooring & wall tiling | 17, 19 |
| 21 | Check sizes for carpentry & modular | 20 |
| 22 | Carpentry / modular furniture install | 20, 21 |
| 23 | Painting first coat | 22 |
| 24 | Electrical final fix (switches, lights) | 23 |
| 25 | AC units install & commissioning | 23 |
| 26 | Sanitary fixtures | 23 |
| 27 | Painting final coat & touch-ups | 24, 25, 26 |
| 28 | Curtains & blinds | 27 |
| 29 | Deep clean | 27, 28 |
| 30 | Snag list & fixes | 29 |
| 31 | Handover | 30 |

From the 2026-12-15 research (docs/RESEARCH.md): design first, with the client's sign-offs as steps, and site work
only after vendors have work orders. Top-down and dirty before clean: false ceiling, then putty & primer, then the
floor. A ponding test after waterproofing, before tiling. Sizes re-checked after tiling, before carpentry is cut.
Paint in two coats: first coat before the fittings, final coat after. Optional work (AC, curtains) can be cancelled:
the steps after it also wait on the step before it, so cancelling one never lets the next start early.
