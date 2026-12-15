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
| Who did something: `SET LOCAL app.person_id = '<id>'` inside the transaction | Lets triggers record the actor without an app server (used from Phase 2). |

The "same project" composite keys (Phase 2, rule 1) are built into the tables already, since adding
them later would have meant rewriting every foreign key. The other order-of-work rules (task gating,
cycles, vendor trade check, one IFC per drawing, notifications, activity log) come in Phase 2.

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
(Phase 2 adds: only one `issued_for_construction` revision per drawing.)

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
A named set of reusable templates, e.g. `residential_interior` (seeded in Phase 2).

### task_template
One reusable step: `step_no` (unique in the set), `name`, `description`, `stage_id`, `trade_id`
(null for the studio's own work like survey and handover), `default_duration_days`.

### task_template_dependency
"Template A needs template B finished first". Both ends must be in the same template set (composite FK
on `(template_set, id)`). No self-dependency. (Phase 2 adds the cycle check.)

### task
A piece of work on one project.

| Field | Notes |
|---|---|
| task_no | human number in the project ('task 5'), unique in the project |
| name, description | |
| status | `planned`, `confirmed`, `in_progress`, `done`, `verified`, `cancelled` |
| stage_id, trade_id | the trade decides which vendors may be assigned (Phase 2) |
| space_id | optional: a room-specific task |
| owner_person_id | the studio person responsible; must be a project member; gets the "you're unblocked" notification |
| task_template_id | which template it was copied from |
| planned_start/end, actual_start/end, done_at, verified_at | |

### task_dependency
"`task_id` can't start until `depends_on_task_id` is finished". Both tasks must be in the same project
(composite FKs on `(project_id, id)`). No self-dependency. (Phase 2 adds: gating, cycle check, notifications.)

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
| parsed | the JSON the parser or Claude produced |
| errors | row-level validation errors shown before anything is written |
| parser | which importer or model did the parsing |

Rows that carry `intake_batch_id`: `vendor`, `space`, `site_visit`, `measurement`, `observation`, `file`, `message`.

### activity_log
Append-only history: `entity_type` + `entity_id` (which row), `action`, `old_value` / `new_value` (jsonb),
`actor_person_id` (from `app.person_id`), `db_user`, `occurred_at`. Phase 2 makes every task status change land here.

### schema_migration
Created by `scripts/migrate.ts`: which migration files have run, with a checksum so an applied file can't be quietly edited.
