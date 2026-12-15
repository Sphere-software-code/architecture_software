-- 001_core_schema.sql
-- Phase 1: every table of the system, with its keys and checks.
--
-- Conventions (see docs/SCHEMA.md):
--   * ids are bigint identity; statuses are text + CHECK (no enums).
--   * lengths are whole millimetres; money is numeric(14,2) in the project's currency.
--   * every project-scoped table carries project_id and UNIQUE (project_id, id), and points at
--     other project rows through composite FKs on (project_id, <x>_id). That makes it impossible
--     to link a row to another project's room, task, drawing, etc.
--   * the order-of-work rules (task gating, cycles, vendor trade, IFC, notifications, activity log)
--     come in Phase 2 as triggers and functions.

-- ---------------------------------------------------------------- helpers

CREATE FUNCTION set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;

-- ---------------------------------------------------------------- people

CREATE TABLE person (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  full_name   text NOT NULL CHECK (btrim(full_name) <> ''),
  role        text NOT NULL CHECK (role IN ('principal','project_lead','designer','site_supervisor','accounts')),
  email       text,
  phone       text,
  is_active   boolean NOT NULL DEFAULT true,
  notes       text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX person_email_uq ON person (lower(email)) WHERE email IS NOT NULL;

CREATE TABLE client (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name            text NOT NULL CHECK (btrim(name) <> ''),
  client_type     text NOT NULL DEFAULT 'individual' CHECK (client_type IN ('individual','company')),
  contact_person  text,
  email           text,
  phone           text,
  billing_address text,
  gstin           text,
  notes           text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------- reference lists

CREATE TABLE trade (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code        text NOT NULL UNIQUE CHECK (code ~ '^[a-z][a-z0-9_]*$'),
  name        text NOT NULL,
  sort_order  integer NOT NULL DEFAULT 0
);

CREATE TABLE stage (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code        text NOT NULL UNIQUE CHECK (code ~ '^[a-z][a-z0-9_]*$'),
  name        text NOT NULL,
  sort_order  integer NOT NULL
);

-- ---------------------------------------------------------------- brands, products, vendors

CREATE TABLE brand (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name        text NOT NULL CHECK (btrim(name) <> ''),
  website     text,
  notes       text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX brand_name_uq ON brand (lower(name));

CREATE TABLE product (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  brand_id      bigint NOT NULL REFERENCES brand,
  trade_id      bigint REFERENCES trade,
  model_number  text NOT NULL CHECK (btrim(model_number) <> ''),
  name          text,
  category      text,                     -- free text, e.g. 'split AC', 'VRV indoor unit', 'WC'
  specs         jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(specs) = 'object'),
  datasheet_url text,
  notes         text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (brand_id, model_number)
);

CREATE TABLE vendor (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name            text NOT NULL CHECK (btrim(name) <> ''),
  vendor_type     text NOT NULL DEFAULT 'company' CHECK (vendor_type IN ('company','individual')),
  contact_person  text,
  phone           text,
  whatsapp        text,
  email           text,
  address         text,
  city            text,
  gstin           text,
  is_active       boolean NOT NULL DEFAULT true,
  notes           text,
  intake_batch_id bigint,                 -- FK added below, once intake_batch exists
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

-- Which trades a vendor works in, and what they actually do in that trade.
CREATE TABLE vendor_trade (
  vendor_id      bigint NOT NULL REFERENCES vendor ON DELETE CASCADE,
  trade_id       bigint NOT NULL REFERENCES trade,
  does_design    boolean NOT NULL DEFAULT false,
  does_supply    boolean NOT NULL DEFAULT false,
  does_install   boolean NOT NULL DEFAULT false,
  does_maintain  boolean NOT NULL DEFAULT false,
  notes          text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (vendor_id, trade_id),
  CONSTRAINT vendor_trade_does_something CHECK (does_design OR does_supply OR does_install OR does_maintain)
);
CREATE INDEX vendor_trade_trade_idx ON vendor_trade (trade_id);

CREATE TABLE vendor_brand (
  vendor_id     bigint NOT NULL REFERENCES vendor ON DELETE CASCADE,
  brand_id      bigint NOT NULL REFERENCES brand,
  relationship  text NOT NULL CHECK (relationship IN ('authorised_dealer','service_partner','distributor')),
  verified_on   date,                     -- when we last saw proof (certificate, brand website listing)
  notes         text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (vendor_id, brand_id, relationship)
);
CREATE INDEX vendor_brand_brand_idx ON vendor_brand (brand_id);

-- ---------------------------------------------------------------- projects

CREATE TABLE project (
  id                    bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code                  text NOT NULL UNIQUE CHECK (btrim(code) <> ''),
  name                  text NOT NULL CHECK (btrim(name) <> ''),
  client_id             bigint REFERENCES client,
  project_type          text NOT NULL DEFAULT 'residential'
                          CHECK (project_type IN ('residential','office','retail','hospitality','other')),
  status                text NOT NULL DEFAULT 'enquiry'
                          CHECK (status IN ('enquiry','active','on_hold','completed','cancelled')),
  site_address          text,
  city                  text,
  carpet_area_sqft      numeric(10,2) CHECK (carpet_area_sqft > 0),
  budget_amount         numeric(14,2) CHECK (budget_amount >= 0),
  currency              text NOT NULL DEFAULT 'INR' CHECK (currency ~ '^[A-Z]{3}$'),
  start_date            date,
  target_handover_date  date,
  notes                 text,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CHECK (target_handover_date IS NULL OR start_date IS NULL OR target_handover_date >= start_date)
);

-- Who from the studio works on a project. Task owners and task participants must be members.
CREATE TABLE project_member (
  project_id    bigint NOT NULL REFERENCES project,
  person_id     bigint NOT NULL REFERENCES person,
  project_role  text NOT NULL CHECK (project_role IN ('principal','project_lead','designer','site_supervisor','accounts')),
  joined_on     date NOT NULL DEFAULT current_date,
  left_on       date,
  PRIMARY KEY (project_id, person_id),
  CHECK (left_on IS NULL OR left_on >= joined_on)
);
CREATE INDEX project_member_person_idx ON project_member (person_id);

CREATE TABLE project_stage (
  project_id     bigint NOT NULL REFERENCES project,
  stage_id       bigint NOT NULL REFERENCES stage,
  status         text NOT NULL DEFAULT 'not_started'
                   CHECK (status IN ('not_started','in_progress','done','skipped')),
  planned_start  date,
  planned_end    date,
  actual_start   date,
  actual_end     date,
  notes          text,
  PRIMARY KEY (project_id, stage_id),
  CHECK (planned_end IS NULL OR planned_start IS NULL OR planned_end >= planned_start),
  CHECK (actual_end IS NULL OR actual_start IS NULL OR actual_end >= actual_start)
);

-- ---------------------------------------------------------------- intake (traceability of every import)

CREATE TABLE intake_batch (
  id                   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id           bigint REFERENCES project,      -- null for non-project imports (e.g. a vendor list)
  method               text NOT NULL CHECK (method IN ('form','excel','paste')),
  status               text NOT NULL DEFAULT 'received'
                         CHECK (status IN ('received','parsed','reviewed','committed','rejected')),
  raw_text             text,                           -- exactly what was pasted / typed
  source_filename      text,                           -- for Excel uploads
  source_sha256        text CHECK (source_sha256 ~ '^[0-9a-f]{64}$'),
  parsed               jsonb,                          -- what the parser / AI produced
  errors               jsonb,                          -- row-level validation errors
  parser               text,                           -- e.g. 'xlsx-importer v1', 'claude-sonnet-5-5'
  created_by_person_id bigint REFERENCES person,
  received_at          timestamptz NOT NULL DEFAULT now(),
  parsed_at            timestamptz,
  reviewed_at          timestamptz,
  committed_at         timestamptz,
  rejected_at          timestamptz,
  notes                text,
  CHECK (raw_text IS NOT NULL OR source_filename IS NOT NULL OR method = 'form'),
  CHECK ((status = 'committed') = (committed_at IS NOT NULL)),
  CHECK ((status = 'rejected')  = (rejected_at IS NOT NULL))
);
CREATE INDEX intake_batch_project_idx ON intake_batch (project_id);

ALTER TABLE vendor ADD FOREIGN KEY (intake_batch_id) REFERENCES intake_batch;

-- ---------------------------------------------------------------- spaces and site survey

CREATE TABLE space (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id       bigint NOT NULL REFERENCES project,
  name             text NOT NULL CHECK (btrim(name) <> ''),    -- as the client calls it: 'Living', 'Master bed'
  space_type       text CHECK (space_type IN ('living','dining','kitchen','bedroom','bathroom','toilet',
                     'balcony','utility','foyer','passage','study','pooja','store','terrace',
                     'office','cabin','meeting','reception','pantry','other')),
  floor_label      text,                                       -- 'Ground', '1st', 'Mezzanine'
  length_mm        integer CHECK (length_mm > 0),
  width_mm         integer CHECK (width_mm > 0),
  height_mm        integer CHECK (height_mm > 0),              -- floor to slab/ceiling
  -- 1 sq ft = 304.8 mm x 304.8 mm = 92,903.04 mm²; only meaningful for rectangular rooms.
  area_sqft        numeric(10,2) GENERATED ALWAYS AS
                     (round((length_mm::numeric * width_mm::numeric) / 92903.04, 2)) STORED,
  notes            text,
  intake_batch_id  bigint REFERENCES intake_batch,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, id),
  UNIQUE (project_id, name)
);

CREATE TABLE site_visit (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id       bigint NOT NULL REFERENCES project,
  visit_date       date NOT NULL,
  purpose          text NOT NULL DEFAULT 'survey'
                     CHECK (purpose IN ('survey','measurement','progress','quality_check','snag','handover','other')),
  led_by_person_id bigint REFERENCES person,
  attendees        text,                                       -- free text: 'client + electrician Ramesh'
  notes            text,
  intake_batch_id  bigint REFERENCES intake_batch,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, id)
);

-- One row = one number taken on site.
CREATE TABLE measurement (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id       bigint NOT NULL REFERENCES project,
  site_visit_id    bigint NOT NULL,
  space_id         bigint,                                     -- null = not tied to one room (e.g. shaft, corridor run)
  element_type     text NOT NULL CHECK (element_type IN ('room','wall','window','door','opening','ceiling','floor',
                     'beam','column','niche','shaft','fixture','other')),
  element_label    text,                                       -- 'W1', 'D2', 'north wall'
  dimension        text NOT NULL CHECK (dimension IN ('length','width','height','depth','sill_height','lintel_height',
                     'diameter','offset','thickness','other')),
  value_mm         integer NOT NULL CHECK (value_mm > 0),
  raw_text         text NOT NULL CHECK (btrim(raw_text) <> ''),-- exactly as typed: 14'6", 4420, 4.42m
  source           text NOT NULL CHECK (source IN ('tape','laser','app')),
  notes            text,
  intake_batch_id  bigint REFERENCES intake_batch,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, id),
  FOREIGN KEY (project_id, site_visit_id) REFERENCES site_visit (project_id, id),
  FOREIGN KEY (project_id, space_id)      REFERENCES space (project_id, id)
);
CREATE INDEX measurement_visit_idx ON measurement (project_id, site_visit_id);
CREATE INDEX measurement_space_idx ON measurement (project_id, space_id);

-- ---------------------------------------------------------------- people on tasks need tasks first

CREATE TABLE task_template_set (
  code         text PRIMARY KEY CHECK (code ~ '^[a-z][a-z0-9_]*$'),
  name         text NOT NULL,
  description  text
);

CREATE TABLE task_template (
  id                    bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  template_set          text NOT NULL REFERENCES task_template_set ON UPDATE CASCADE,
  step_no               integer NOT NULL CHECK (step_no > 0),
  name                  text NOT NULL CHECK (btrim(name) <> ''),
  description           text,
  stage_id              bigint REFERENCES stage,
  trade_id              bigint REFERENCES trade,        -- null = studio's own work (survey, snags, handover)
  default_duration_days integer CHECK (default_duration_days > 0),
  UNIQUE (template_set, step_no),
  UNIQUE (template_set, id)
);

-- Prerequisites between templates. Both ends must be in the same template set.
CREATE TABLE task_template_dependency (
  template_set            text NOT NULL,
  task_template_id        bigint NOT NULL,
  depends_on_template_id  bigint NOT NULL,
  PRIMARY KEY (task_template_id, depends_on_template_id),
  CHECK (task_template_id <> depends_on_template_id),
  FOREIGN KEY (template_set, task_template_id)       REFERENCES task_template (template_set, id) ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY (template_set, depends_on_template_id) REFERENCES task_template (template_set, id) ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE task (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id        bigint NOT NULL REFERENCES project,
  task_no           integer NOT NULL CHECK (task_no > 0),   -- human number within the project ('task 5')
  name              text NOT NULL CHECK (btrim(name) <> ''),
  description       text,
  status            text NOT NULL DEFAULT 'planned'
                      CHECK (status IN ('planned','confirmed','in_progress','done','verified','cancelled')),
  stage_id          bigint REFERENCES stage,
  trade_id          bigint REFERENCES trade,
  space_id          bigint,                                -- null = whole project
  owner_person_id   bigint,                                -- studio person responsible; gets notifications
  task_template_id  bigint REFERENCES task_template,       -- where it was copied from, if anywhere
  planned_start     date,
  planned_end       date,
  actual_start      date,
  actual_end        date,
  done_at           timestamptz,
  verified_at       timestamptz,
  notes             text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, id),
  UNIQUE (project_id, task_no),
  FOREIGN KEY (project_id, space_id)        REFERENCES space (project_id, id),
  FOREIGN KEY (project_id, owner_person_id) REFERENCES project_member (project_id, person_id),
  CHECK (planned_end IS NULL OR planned_start IS NULL OR planned_end >= planned_start),
  CHECK (actual_end IS NULL OR actual_start IS NULL OR actual_end >= actual_start)
);
CREATE INDEX task_owner_idx ON task (owner_person_id);

-- "task_id cannot start until depends_on_task_id is finished". Same project enforced by the composite FKs.
CREATE TABLE task_dependency (
  project_id          bigint NOT NULL,
  task_id             bigint NOT NULL,
  depends_on_task_id  bigint NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (task_id, depends_on_task_id),
  CHECK (task_id <> depends_on_task_id),
  FOREIGN KEY (project_id, task_id)            REFERENCES task (project_id, id) ON DELETE CASCADE,
  FOREIGN KEY (project_id, depends_on_task_id) REFERENCES task (project_id, id) ON DELETE CASCADE
);
CREATE INDEX task_dependency_prereq_idx ON task_dependency (depends_on_task_id);

-- Who does / checks / approves a task. Exactly one of person (studio member) or vendor.
CREATE TABLE task_participant (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id  bigint NOT NULL,
  task_id     bigint NOT NULL,
  role        text NOT NULL CHECK (role IN ('doer','checker','approver')),
  person_id   bigint,
  vendor_id   bigint REFERENCES vendor,
  notes       text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(person_id, vendor_id) = 1),
  FOREIGN KEY (project_id, task_id)   REFERENCES task (project_id, id) ON DELETE CASCADE,
  FOREIGN KEY (project_id, person_id) REFERENCES project_member (project_id, person_id)
);
CREATE UNIQUE INDEX task_participant_person_uq ON task_participant (task_id, role, person_id) WHERE person_id IS NOT NULL;
CREATE UNIQUE INDEX task_participant_vendor_uq ON task_participant (task_id, role, vendor_id) WHERE vendor_id IS NOT NULL;
CREATE INDEX task_participant_vendor_idx ON task_participant (vendor_id);

-- ---------------------------------------------------------------- observations and files

CREATE TABLE observation (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id       bigint NOT NULL REFERENCES project,
  site_visit_id    bigint NOT NULL,
  space_id         bigint,
  category         text NOT NULL CHECK (category IN ('crack','damp_seepage','leak','structural','electrical','plumbing',
                     'surface_damage','uneven_floor','pest','existing_fixture','other')),
  severity         text NOT NULL CHECK (severity IN ('low','medium','high','critical')),
  description      text NOT NULL CHECK (btrim(description) <> ''),
  location_detail  text,                                       -- 'near balcony door, 1 m from floor'
  action_needed    text,
  status           text NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','resolved','wont_fix')),
  task_id          bigint,                                     -- the task that will deal with it, if any
  intake_batch_id  bigint REFERENCES intake_batch,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, id),
  FOREIGN KEY (project_id, site_visit_id) REFERENCES site_visit (project_id, id),
  FOREIGN KEY (project_id, space_id)      REFERENCES space (project_id, id),
  FOREIGN KEY (project_id, task_id)       REFERENCES task (project_id, id)
);
CREATE INDEX observation_visit_idx ON observation (project_id, site_visit_id);

CREATE TABLE file (
  id                   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id           bigint NOT NULL REFERENCES project,
  original_filename    text NOT NULL,
  storage_key          text NOT NULL UNIQUE,                  -- S3-style key, e.g. originals/p12/2026/12/<sha256>.dwg
  sha256               text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  mime_type            text NOT NULL,
  size_bytes           bigint NOT NULL CHECK (size_bytes >= 0),
  preview_storage_key  text,
  preview_status       text NOT NULL DEFAULT 'none'
                         CHECK (preview_status IN ('none','pending','ready','failed','not_supported')),
  preview_error        text,
  uploaded_by_person_id bigint REFERENCES person,
  intake_batch_id      bigint REFERENCES intake_batch,
  uploaded_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, id),
  CHECK (preview_status <> 'ready' OR preview_storage_key IS NOT NULL)
);
CREATE INDEX file_sha256_idx ON file (sha256);

CREATE TABLE observation_file (
  project_id      bigint NOT NULL,
  observation_id  bigint NOT NULL,
  file_id         bigint NOT NULL,
  caption         text,
  PRIMARY KEY (observation_id, file_id),
  FOREIGN KEY (project_id, observation_id) REFERENCES observation (project_id, id) ON DELETE CASCADE,
  FOREIGN KEY (project_id, file_id)        REFERENCES file (project_id, id)
);

-- ---------------------------------------------------------------- drawings

CREATE TABLE drawing (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id  bigint NOT NULL REFERENCES project,
  number      text NOT NULL CHECK (btrim(number) <> ''),     -- 'A-101', 'E-02'
  title       text NOT NULL,
  discipline  text NOT NULL CHECK (discipline IN ('architectural','interior','furniture','electrical','lighting',
                'plumbing','hvac','structural','false_ceiling','other')),
  space_id    bigint,
  notes       text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, id),
  UNIQUE (project_id, number),
  FOREIGN KEY (project_id, space_id) REFERENCES space (project_id, id)
);

CREATE TABLE drawing_revision (
  id                      bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id              bigint NOT NULL,
  drawing_id              bigint NOT NULL,
  revision_code           text NOT NULL CHECK (btrim(revision_code) <> ''),   -- 'P1', 'R0', 'R1'
  status                  text NOT NULL DEFAULT 'draft'
                            CHECK (status IN ('draft','for_review','approved','issued_for_construction','superseded')),
  file_id                 bigint,
  prepared_by_person_id   bigint REFERENCES person,
  issued_at               timestamptz,
  change_note             text,
  created_at              timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, id),
  UNIQUE (drawing_id, revision_code),
  FOREIGN KEY (project_id, drawing_id) REFERENCES drawing (project_id, id),
  FOREIGN KEY (project_id, file_id)    REFERENCES file (project_id, id)
);

-- ---------------------------------------------------------------- bill of quantities

CREATE TABLE boq_item (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id   bigint NOT NULL REFERENCES project,
  line_no      integer NOT NULL CHECK (line_no > 0),
  space_id     bigint,                                       -- null = applies to the whole project
  trade_id     bigint NOT NULL REFERENCES trade,
  product_id   bigint REFERENCES product,
  description  text NOT NULL CHECK (btrim(description) <> ''),
  unit         text NOT NULL CHECK (unit IN ('nos','sqft','sqm','rft','rmt','cum','kg','ltr','set','point','lot','lumpsum')),
  qty          numeric(12,3) NOT NULL CHECK (qty >= 0),
  rate         numeric(14,2) NOT NULL DEFAULT 0 CHECK (rate >= 0),
  amount       numeric(16,2) GENERATED ALWAYS AS (round(qty * rate, 2)) STORED,
  notes        text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, id),
  UNIQUE (project_id, line_no),
  FOREIGN KEY (project_id, space_id) REFERENCES space (project_id, id)
);

-- ---------------------------------------------------------------- approvals, messages, notifications

CREATE TABLE approval (
  id                    bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id            bigint NOT NULL REFERENCES project,
  title                 text NOT NULL CHECK (btrim(title) <> ''),  -- 'Client sign-off on living room concept'
  -- What is being approved: at most one of these, or none for a free-standing approval.
  task_id               bigint,
  drawing_revision_id   bigint,
  observation_id        bigint,
  stage_id              bigint REFERENCES stage,
  approver_kind         text NOT NULL CHECK (approver_kind IN ('person','client')),
  approver_person_id    bigint REFERENCES person,
  requested_by_person_id bigint REFERENCES person,
  status                text NOT NULL DEFAULT 'pending'
                          CHECK (status IN ('pending','approved','rejected','changes_requested','withdrawn')),
  requested_at          timestamptz NOT NULL DEFAULT now(),
  decided_at            timestamptz,
  decision_note         text,
  UNIQUE (project_id, id),
  FOREIGN KEY (project_id, task_id)             REFERENCES task (project_id, id),
  FOREIGN KEY (project_id, drawing_revision_id) REFERENCES drawing_revision (project_id, id),
  FOREIGN KEY (project_id, observation_id)      REFERENCES observation (project_id, id),
  CHECK (num_nonnulls(task_id, drawing_revision_id, observation_id, stage_id) <= 1),
  CHECK ((approver_kind = 'person') = (approver_person_id IS NOT NULL)),
  CHECK ((status = 'pending') = (decided_at IS NULL))      -- withdrawn also records when
);

CREATE TABLE message (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id        bigint NOT NULL REFERENCES project,
  channel           text NOT NULL CHECK (channel IN ('app','whatsapp','email','call_note')),
  sender_kind       text NOT NULL CHECK (sender_kind IN ('person','client','vendor','other')),
  sender_person_id  bigint REFERENCES person,
  sender_vendor_id  bigint REFERENCES vendor,
  sender_name       text,                                    -- for 'client' / 'other', or as shown on WhatsApp
  body              text NOT NULL CHECK (btrim(body) <> ''),
  sent_at           timestamptz NOT NULL DEFAULT now(),
  task_id           bigint,
  drawing_id        bigint,
  observation_id    bigint,
  reply_to_id       bigint,
  intake_batch_id   bigint REFERENCES intake_batch,
  created_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, id),
  FOREIGN KEY (project_id, task_id)        REFERENCES task (project_id, id),
  FOREIGN KEY (project_id, drawing_id)     REFERENCES drawing (project_id, id),
  FOREIGN KEY (project_id, observation_id) REFERENCES observation (project_id, id),
  FOREIGN KEY (project_id, reply_to_id)    REFERENCES message (project_id, id),
  CHECK ((sender_kind = 'person') = (sender_person_id IS NOT NULL)),
  CHECK ((sender_kind = 'vendor') = (sender_vendor_id IS NOT NULL))
);
CREATE INDEX message_project_time_idx ON message (project_id, sent_at);

CREATE TABLE notification (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id  bigint REFERENCES project,
  person_id   bigint NOT NULL REFERENCES person,           -- recipient
  kind        text NOT NULL CHECK (kind IN ('task_unblocked','approval_requested','approval_decided','message','system')),
  title       text NOT NULL,
  body        text,
  task_id     bigint,
  approval_id bigint,
  created_at  timestamptz NOT NULL DEFAULT now(),
  read_at     timestamptz,
  FOREIGN KEY (project_id, task_id)     REFERENCES task (project_id, id) ON DELETE CASCADE,
  FOREIGN KEY (project_id, approval_id) REFERENCES approval (project_id, id) ON DELETE CASCADE
);
CREATE INDEX notification_unread_idx ON notification (person_id) WHERE read_at IS NULL;

-- Append-only history. Phase 2 triggers write task status changes here.
-- Who did it: scripts run  SET LOCAL app.person_id = '<id>'  inside their transaction.
CREATE TABLE activity_log (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id       bigint REFERENCES project,
  entity_type      text NOT NULL,                          -- table name: 'task', 'drawing_revision', ...
  entity_id        bigint NOT NULL,
  action           text NOT NULL,                          -- 'created', 'status_changed', 'imported', ...
  old_value        jsonb,
  new_value        jsonb,
  actor_person_id  bigint REFERENCES person,
  db_user          text NOT NULL DEFAULT current_user,
  occurred_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX activity_log_entity_idx ON activity_log (entity_type, entity_id);
CREATE INDEX activity_log_project_idx ON activity_log (project_id, occurred_at);

-- ---------------------------------------------------------------- updated_at triggers

DO $$
DECLARE t text;
BEGIN
  FOR t IN SELECT c.table_name FROM information_schema.columns c
           WHERE c.table_schema = 'public' AND c.column_name = 'updated_at'
  LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at()',
                   t || '_set_updated_at', t);
  END LOOP;
END $$;

-- ---------------------------------------------------------------- handy views

-- "Who only sells vs who also executes" per vendor and trade.
CREATE VIEW vendor_capability AS
SELECT v.id AS vendor_id, v.name AS vendor, t.code AS trade_code, t.name AS trade,
       vt.does_design, vt.does_supply, vt.does_install, vt.does_maintain,
       CASE WHEN vt.does_install OR vt.does_maintain THEN 'executes'
            WHEN vt.does_supply THEN 'supplies only'
            ELSE 'design only' END AS capability
FROM vendor_trade vt
JOIN vendor v ON v.id = vt.vendor_id
JOIN trade  t ON t.id = vt.trade_id;

-- Which tasks need more than one person (e.g. a doer plus a checker).
CREATE VIEW task_people AS
SELECT tk.project_id, tk.id AS task_id, tk.task_no, tk.name,
       count(tp.id)                                    AS participants,
       count(tp.id) FILTER (WHERE tp.role = 'doer')     AS doers,
       count(tp.id) FILTER (WHERE tp.role = 'checker')  AS checkers,
       count(tp.id) FILTER (WHERE tp.role = 'approver') AS approvers
FROM task tk
LEFT JOIN task_participant tp ON tp.task_id = tk.id
GROUP BY tk.project_id, tk.id, tk.task_no, tk.name;
