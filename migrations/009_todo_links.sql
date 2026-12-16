-- To-dos that are done by saving data.
--
-- Some template to-dos stand for a piece of data: "Measure every room on a site visit" is done when the survey visit
-- is saved. Such a to-do names the data it needs (task_todo.needs). It ticks itself when that data is saved, by any
-- route (website, paste, Excel, the command line, the API), and keeps a link to it. It can't be ticked by hand
-- without its data: point it at data already saved instead (todo_data_found() offers the latest match).
--
-- A to-do whose task can't start yet (it waits on another step) stays open when the data is saved; the saving
-- itself never fails because of it.

CREATE FUNCTION todo_needs_ok(p_needs text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT p_needs IS NULL OR p_needs IN ('survey_visit', 'measurement_visit', 'snag_visit', 'handover_visit', 'drawing', 'issued_drawing')
$$;

/** The visit purposes that count for a to-do's need: null when the need is not a visit. */
CREATE FUNCTION todo_visit_purposes(p_needs text) RETURNS text[]
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_needs
    WHEN 'survey_visit'      THEN ARRAY['survey', 'measurement']
    WHEN 'measurement_visit' THEN ARRAY['measurement']
    WHEN 'snag_visit'        THEN ARRAY['snag']
    WHEN 'handover_visit'    THEN ARRAY['handover']
  END
$$;

ALTER TABLE task_template_todo ADD COLUMN needs text CONSTRAINT task_template_todo_needs_check CHECK (todo_needs_ok(needs));

ALTER TABLE task_todo
  ADD COLUMN needs text CONSTRAINT task_todo_needs_check CHECK (todo_needs_ok(needs)),
  ADD COLUMN site_visit_id bigint,
  ADD COLUMN drawing_revision_id bigint,
  ADD CONSTRAINT task_todo_site_visit_fk FOREIGN KEY (project_id, site_visit_id) REFERENCES site_visit (project_id, id),
  ADD CONSTRAINT task_todo_drawing_revision_fk FOREIGN KEY (project_id, drawing_revision_id) REFERENCES drawing_revision (project_id, id),
  -- A link only on a to-do that needs that kind of data, and only while it is ticked.
  ADD CONSTRAINT task_todo_link_kind CHECK (
        (site_visit_id IS NULL OR (todo_visit_purposes(needs) IS NOT NULL AND done_at IS NOT NULL))
    AND (drawing_revision_id IS NULL OR (needs IN ('drawing', 'issued_drawing') AND done_at IS NOT NULL))),
  -- Ticked means its data is there.
  ADD CONSTRAINT task_todo_done_with_data CHECK (
    done_at IS NULL OR needs IS NULL
    OR (todo_visit_purposes(needs) IS NOT NULL AND site_visit_id IS NOT NULL)
    OR (needs IN ('drawing', 'issued_drawing') AND drawing_revision_id IS NOT NULL));

COMMENT ON COLUMN task_todo.needs IS 'The data that does this to-do (a visit of a purpose, a drawing, an issued revision); null = a plain tick';
COMMENT ON COLUMN task_todo.site_visit_id IS 'The visit that did this to-do';
COMMENT ON COLUMN task_todo.drawing_revision_id IS 'The drawing revision that did this to-do';

CREATE INDEX task_todo_needs_open_idx ON task_todo (project_id, needs) WHERE needs IS NOT NULL AND done_at IS NULL;
CREATE INDEX task_todo_site_visit_idx ON task_todo (site_visit_id) WHERE site_visit_id IS NOT NULL;
CREATE INDEX task_todo_drawing_revision_idx ON task_todo (drawing_revision_id) WHERE drawing_revision_id IS NOT NULL;

/** How a piece of linked data reads in a sentence: "the survey visit of 14 Dec", "A-101 R1, issued for construction". */
CREATE FUNCTION todo_data_label(p_visit bigint, p_revision bigint) RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT coalesce(
    (SELECT 'the ' || replace(v.purpose, '_', ' ') || ' visit of ' || to_char(v.visit_date, 'FMDD Mon') FROM site_visit v WHERE v.id = p_visit),
    (SELECT d.number || ' ' || r.revision_code || CASE WHEN r.status = 'issued_for_construction' THEN ', issued for construction' ELSE '' END
       FROM drawing_revision r JOIN drawing d ON d.id = r.drawing_id WHERE r.id = p_revision))
$$;

/** The latest data on the project that would do a to-do with this need: {site_visit_id | drawing_revision_id, label}, or null. */
CREATE FUNCTION todo_data_found(p_project bigint, p_needs text) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  SELECT CASE
    WHEN todo_visit_purposes(p_needs) IS NOT NULL THEN
      (SELECT jsonb_build_object('site_visit_id', v.id, 'label', todo_data_label(v.id, NULL))
         FROM site_visit v WHERE v.project_id = p_project AND v.purpose = ANY(todo_visit_purposes(p_needs))
        ORDER BY v.visit_date DESC, v.id DESC LIMIT 1)
    WHEN p_needs IN ('drawing', 'issued_drawing') THEN
      (SELECT jsonb_build_object('drawing_revision_id', r.id, 'label', todo_data_label(NULL, r.id))
         FROM drawing_revision r WHERE r.project_id = p_project AND (p_needs = 'drawing' OR r.status = 'issued_for_construction')
        ORDER BY r.id DESC LIMIT 1)
  END
$$;

-- Before a to-do changes: a to-do that needs data is ticked only with it, and with the right kind; unticking drops the link.
CREATE FUNCTION task_todo_data_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_purpose text;
  v_status  text;
  v_what    text := CASE NEW.needs WHEN 'survey_visit' THEN 'a survey visit' WHEN 'measurement_visit' THEN 'a measurement visit'
                     WHEN 'snag_visit' THEN 'a snag visit' WHEN 'handover_visit' THEN 'a handover visit'
                     WHEN 'drawing' THEN 'a drawing' WHEN 'issued_drawing' THEN 'a drawing revision issued for construction' END;
BEGIN
  IF NEW.done_at IS NULL THEN
    NEW.site_visit_id := NULL;
    NEW.drawing_revision_id := NULL;
    RETURN NEW;
  END IF;
  IF NEW.needs IS NULL THEN RETURN NEW; END IF;
  IF NEW.site_visit_id IS NULL AND NEW.drawing_revision_id IS NULL THEN
    RAISE EXCEPTION 'This to-do is done by saving %, so it can''t be ticked by hand', v_what
      USING ERRCODE = 'check_violation', HINT = 'Save it from the to-do''s button, or pick one already saved.';
  END IF;
  IF NEW.site_visit_id IS DISTINCT FROM OLD.site_visit_id AND NEW.site_visit_id IS NOT NULL THEN
    SELECT purpose INTO v_purpose FROM site_visit WHERE id = NEW.site_visit_id AND project_id = NEW.project_id;
    IF v_purpose IS NULL OR NOT v_purpose = ANY(coalesce(todo_visit_purposes(NEW.needs), '{}')) THEN
      RAISE EXCEPTION 'This to-do needs %: that is %', v_what,
        coalesce('a ' || replace(v_purpose, '_', ' ') || ' visit', 'not a visit on this project') USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW.drawing_revision_id IS DISTINCT FROM OLD.drawing_revision_id AND NEW.drawing_revision_id IS NOT NULL THEN
    SELECT status INTO v_status FROM drawing_revision WHERE id = NEW.drawing_revision_id AND project_id = NEW.project_id;
    IF v_status IS NULL OR NEW.needs NOT IN ('drawing', 'issued_drawing')
       OR (NEW.needs = 'issued_drawing' AND v_status <> 'issued_for_construction') THEN
      RAISE EXCEPTION 'This to-do needs %: that revision is %', v_what,
        coalesce(replace(v_status, '_', ' '), 'not on this project') USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- Runs before task_todo_check (alphabetical order of BEFORE triggers): the link is settled first.
CREATE TRIGGER task_todo_a_data_check BEFORE INSERT OR UPDATE ON task_todo
  FOR EACH ROW EXECUTE FUNCTION task_todo_data_check();

/**
 * Tick every open to-do on the project that this data does. A to-do whose task can't move yet (it waits on another
 * step, or is locked) stays open: each tick runs in its own savepoint, so the data is saved either way.
 */
CREATE FUNCTION tick_todos_done_by(p_project bigint, p_needs text[], p_visit bigint, p_revision bigint) RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE
  r record;
  n integer := 0;
BEGIN
  FOR r IN SELECT td.id FROM task_todo td JOIN task t ON t.id = td.task_id
            WHERE td.project_id = p_project AND td.done_at IS NULL AND td.needs = ANY(p_needs)
              AND t.status NOT IN ('done', 'verified', 'cancelled')
            ORDER BY t.task_no, td.sort_order, td.id
  LOOP
    BEGIN
      UPDATE task_todo SET done_at = now(), site_visit_id = p_visit, drawing_revision_id = p_revision WHERE id = r.id;
      n := n + 1;
    EXCEPTION WHEN raise_exception OR check_violation THEN
      NULL;  -- the order of work says not yet: leave it for the to-do's "use the ... visit" button later
    END;
  END LOOP;
  RETURN n;
END $$;

CREATE FUNCTION site_visit_ticks_todos() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM tick_todos_done_by(NEW.project_id,
    ARRAY(SELECT k FROM unnest(ARRAY['survey_visit', 'measurement_visit', 'snag_visit', 'handover_visit']) k
           WHERE NEW.purpose = ANY(todo_visit_purposes(k))), NEW.id, NULL);
  RETURN NULL;
END $$;

CREATE TRIGGER site_visit_ticks_todos AFTER INSERT OR UPDATE OF purpose ON site_visit
  FOR EACH ROW EXECUTE FUNCTION site_visit_ticks_todos();

CREATE FUNCTION drawing_revision_ticks_todos() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM tick_todos_done_by(NEW.project_id, ARRAY['drawing'], NULL, NEW.id);
  END IF;
  IF NEW.status = 'issued_for_construction' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status) THEN
    PERFORM tick_todos_done_by(NEW.project_id, ARRAY['issued_drawing'], NULL, NEW.id);
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER drawing_revision_ticks_todos AFTER INSERT OR UPDATE OF status ON drawing_revision
  FOR EACH ROW EXECUTE FUNCTION drawing_revision_ticks_todos();

-- Templates: copy each step's to-dos with what they need.
CREATE OR REPLACE FUNCTION create_tasks_from_templates(p_project_id bigint, p_template_set text) RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE
  v_offset integer;
  v_count  integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM project WHERE id = p_project_id) THEN
    RAISE EXCEPTION 'No project %', p_project_id USING ERRCODE = 'no_data_found';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM task_template WHERE template_set = p_template_set) THEN
    RAISE EXCEPTION 'Template set "%" has no templates', p_template_set USING ERRCODE = 'no_data_found';
  END IF;
  PERFORM lock_task_graph(p_project_id);
  IF EXISTS (SELECT 1 FROM task t JOIN task_template tt ON tt.id = t.task_template_id
              WHERE t.project_id = p_project_id AND tt.template_set = p_template_set) THEN
    RAISE EXCEPTION 'Project % already has tasks from template set "%"', p_project_id, p_template_set
      USING ERRCODE = 'unique_violation';
  END IF;

  SELECT coalesce(max(task_no), 0) INTO v_offset FROM task WHERE project_id = p_project_id;

  INSERT INTO task (project_id, task_no, name, description, stage_id, trade_id, task_template_id)
  SELECT p_project_id, v_offset + tt.step_no, tt.name, tt.description, tt.stage_id, tt.trade_id, tt.id
    FROM task_template tt
   WHERE tt.template_set = p_template_set
   ORDER BY tt.step_no;
  GET DIAGNOSTICS v_count = ROW_COUNT;

  INSERT INTO task_dependency (project_id, task_id, depends_on_task_id)
  SELECT p_project_id, t.id, p.id
    FROM task_template_dependency ttd
    JOIN task t ON t.project_id = p_project_id AND t.task_template_id = ttd.task_template_id
    JOIN task p ON p.project_id = p_project_id AND p.task_template_id = ttd.depends_on_template_id
   WHERE ttd.template_set = p_template_set;

  INSERT INTO task_todo (project_id, task_id, sort_order, text, needs)
  SELECT p_project_id, t.id, td.sort_order, td.text, td.needs
    FROM task t
    JOIN task_template tt ON tt.id = t.task_template_id
    JOIN task_template_todo td ON td.template_set = tt.template_set AND td.step_no = tt.step_no
   WHERE t.project_id = p_project_id AND tt.template_set = p_template_set;

  RETURN v_count;
END $$;

-- The template's to-dos that are done by data (seeds/005 sets the same on a fresh database).
UPDATE task_template_todo t SET needs = x.needs
  FROM (VALUES (2, 1, 'survey_visit'), (3, 1, 'drawing'), (7, 3, 'issued_drawing'),
               (21, 2, 'measurement_visit'), (30, 1, 'snag_visit'), (31, 1, 'handover_visit')) AS x(step_no, sort_order, needs)
 WHERE t.template_set = 'residential_interior_full' AND t.step_no = x.step_no AND t.sort_order = x.sort_order;

-- Projects already made from the template: the same to-dos, while still open, now wait for their data. Ticked ones
-- stay as they were. Nothing is ticked here: data already saved is offered on the to-do instead.
UPDATE task_todo td SET needs = ttd.needs
  FROM task t
  JOIN task_template tt ON tt.id = t.task_template_id
  JOIN task_template_todo ttd ON ttd.template_set = tt.template_set AND ttd.step_no = tt.step_no
 WHERE td.task_id = t.id AND td.done_at IS NULL AND td.needs IS NULL AND ttd.needs IS NOT NULL AND td.text = ttd.text
   AND t.status NOT IN ('verified', 'cancelled');
