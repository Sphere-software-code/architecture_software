-- To-dos: a checklist inside each task (user's choice, 2026-12-15).
--
-- Each to-do can be given to one person on the project team; none means the task's owner. Ticking moves the task
-- on the board, in the database so every screen and script behaves the same:
--   * the first tick starts the task (in_progress),
--   * the last tick finishes it (done),
--   * unticking a to-do of a finished task, or adding a new one to it, moves it back to in_progress.
-- The order-of-work rules still hold, because the move is an ordinary status change: a tick can't start a task that
-- waits on unfinished prerequisites, and can't reopen a finished task once something that waits on it has started.
-- A task with open to-dos can't be marked done or verified by hand either. Verified and cancelled tasks keep
-- their to-dos as they are.
--
-- Templates carry a starting checklist per step (task_template_todo); create_tasks_from_templates copies it into
-- new tasks only. Existing tasks start with no to-dos.

CREATE TABLE task_todo (
  id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id         bigint NOT NULL,
  task_id            bigint NOT NULL,
  sort_order         integer NOT NULL DEFAULT 0,
  text               text NOT NULL,
  person_id          bigint,                     -- who it is given to; null = the task's owner
  done_at            timestamptz,                -- ticked when set
  done_by_person_id  bigint REFERENCES person,   -- who ticked it (from current_actor())
  created_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT task_todo_text_check CHECK (btrim(text) <> '' AND length(text) <= 300),
  FOREIGN KEY (project_id, task_id)   REFERENCES task (project_id, id) ON DELETE CASCADE,
  FOREIGN KEY (project_id, person_id) REFERENCES project_member (project_id, person_id)
);
CREATE INDEX task_todo_task_idx   ON task_todo (task_id, sort_order, id);
CREATE INDEX task_todo_person_idx ON task_todo (person_id) WHERE done_at IS NULL;

COMMENT ON TABLE task_todo IS 'Checklist items inside a task; ticking them moves the task (see migration 004)';
COMMENT ON COLUMN task_todo.person_id IS 'Who the to-do is given to; null = the task''s owner';

CREATE TABLE task_template_todo (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  template_set  text NOT NULL,
  step_no       integer NOT NULL,
  sort_order    integer NOT NULL,
  text          text NOT NULL,
  CONSTRAINT task_template_todo_text_check CHECK (btrim(text) <> '' AND length(text) <= 300),
  UNIQUE (template_set, step_no, sort_order),
  FOREIGN KEY (template_set, step_no) REFERENCES task_template (template_set, step_no) ON DELETE CASCADE
);
COMMENT ON TABLE task_template_todo IS 'Starting checklist for a template step, copied into tasks made from it';

-- Before a to-do changes: locked once its task is verified or cancelled; remember who ticked it.
CREATE FUNCTION task_todo_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  t task;
BEGIN
  SELECT * INTO t FROM task WHERE id = NEW.task_id;
  IF t.status IN ('verified', 'cancelled') THEN
    RAISE EXCEPTION 'Task #% % is %: its to-dos can''t change', t.task_no, t.name, t.status
      USING ERRCODE = 'check_violation',
            HINT = 'Move the task back to in progress first, or add a new task.';
  END IF;
  IF NEW.done_at IS NOT NULL AND (TG_OP = 'INSERT' OR OLD.done_at IS NULL) THEN
    NEW.done_by_person_id := coalesce(NEW.done_by_person_id, current_actor());
  ELSIF NEW.done_at IS NULL THEN
    NEW.done_by_person_id := NULL;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER task_todo_check BEFORE INSERT OR UPDATE ON task_todo
  FOR EACH ROW EXECUTE FUNCTION task_todo_check();

-- After to-dos change: move the task. The task row is locked before counting, so two people ticking the last two
-- to-dos at the same moment still finish the task (the second one counts after the first has committed).
CREATE FUNCTION task_todo_move_task() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_task_id bigint := CASE WHEN TG_OP = 'DELETE' THEN OLD.task_id ELSE NEW.task_id END;
  v_status  text;
  v_total   integer;
  v_done    integer;
BEGIN
  SELECT status INTO v_status FROM task WHERE id = v_task_id FOR UPDATE;
  IF v_status IS NULL OR v_status IN ('verified', 'cancelled') THEN RETURN NULL; END IF;
  SELECT count(*), count(done_at) INTO v_total, v_done FROM task_todo WHERE task_id = v_task_id;
  IF v_total = 0 THEN RETURN NULL; END IF;

  -- Dates as the website's buttons set them: the studio's day (India), filled only when empty.
  IF v_done = v_total AND v_status <> 'done' THEN
    UPDATE task SET status = 'done',
           actual_start = coalesce(actual_start, (now() AT TIME ZONE 'Asia/Kolkata')::date),
           actual_end   = coalesce(actual_end, greatest((now() AT TIME ZONE 'Asia/Kolkata')::date, actual_start))
     WHERE id = v_task_id;
  ELSIF v_done < v_total AND v_status = 'done' THEN
    UPDATE task SET status = 'in_progress' WHERE id = v_task_id;
  ELSIF v_done > 0 AND v_status IN ('planned', 'confirmed') THEN
    UPDATE task SET status = 'in_progress', actual_start = coalesce(actual_start, (now() AT TIME ZONE 'Asia/Kolkata')::date)
     WHERE id = v_task_id;
  END IF;

  IF TG_OP = 'UPDATE' AND (OLD.done_at IS NULL) <> (NEW.done_at IS NULL) THEN
    INSERT INTO activity_log (project_id, entity_type, entity_id, action, old_value, new_value, actor_person_id)
    SELECT NEW.project_id, 'task_todo', NEW.id, CASE WHEN NEW.done_at IS NULL THEN 'unticked' ELSE 'ticked' END,
           NULL, jsonb_build_object('task_no', t.task_no, 'task', t.name, 'todo', NEW.text), current_actor()
      FROM task t WHERE t.id = NEW.task_id;
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER task_todo_move_task AFTER INSERT OR DELETE OR UPDATE OF done_at ON task_todo
  FOR EACH ROW EXECUTE FUNCTION task_todo_move_task();

-- By hand: a task with open to-dos can't be marked done or verified.
CREATE FUNCTION task_todo_status_gate() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_open integer;
BEGIN
  IF NEW.status IN ('done', 'verified') AND NEW.status IS DISTINCT FROM OLD.status THEN
    SELECT count(*) INTO v_open FROM task_todo WHERE task_id = NEW.id AND done_at IS NULL;
    IF v_open > 0 THEN
      RAISE EXCEPTION 'Task #% % has % to-do% still open', NEW.task_no, NEW.name, v_open, CASE WHEN v_open = 1 THEN '' ELSE 's' END
        USING ERRCODE = 'check_violation',
              HINT = 'Tick them (or remove the ones that no longer apply) and the task finishes by itself.';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER task_todo_status_gate BEFORE UPDATE OF status ON task
  FOR EACH ROW EXECUTE FUNCTION task_todo_status_gate();

-- Templates: also copy each step's starting checklist into the new tasks.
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

  INSERT INTO task_todo (project_id, task_id, sort_order, text)
  SELECT p_project_id, t.id, td.sort_order, td.text
    FROM task t
    JOIN task_template tt ON tt.id = t.task_template_id
    JOIN task_template_todo td ON td.template_set = tt.template_set AND td.step_no = tt.step_no
   WHERE t.project_id = p_project_id AND tt.template_set = p_template_set;

  RETURN v_count;
END $$;

-- The board view gains the to-do counts (new columns go last, so the view can be replaced in place).
CREATE OR REPLACE VIEW task_board AS
SELECT t.project_id, t.id AS task_id, t.task_no, t.name, t.status,
       tr.name AS trade, st.name AS stage, owner.full_name AS owner,
       w.waiting_on,
       (w.waiting_on IS NULL AND t.status = 'planned') AS ready_to_start,
       (SELECT string_agg(coalesce(v.name, pp.full_name) || ' (' || tp.role || ')', ', ' ORDER BY tp.role, tp.id)
          FROM task_participant tp
          LEFT JOIN vendor v  ON v.id = tp.vendor_id
          LEFT JOIN person pp ON pp.id = tp.person_id
         WHERE tp.task_id = t.id) AS people,
       t.planned_start, t.planned_end,
       (SELECT count(*) FROM task_todo td WHERE td.task_id = t.id)::integer AS todos_total,
       (SELECT count(td.done_at) FROM task_todo td WHERE td.task_id = t.id)::integer AS todos_done
  FROM task t
  LEFT JOIN trade  tr    ON tr.id = t.trade_id
  LEFT JOIN stage  st    ON st.id = t.stage_id
  LEFT JOIN person owner ON owner.id = t.owner_person_id
  CROSS JOIN LATERAL (
    SELECT string_agg(format('#%s %s', p.task_no, p.name), ', ' ORDER BY p.task_no) AS waiting_on
      FROM task_dependency d JOIN task p ON p.id = d.depends_on_task_id
     WHERE d.task_id = t.id AND NOT task_status_finished(p.status)
  ) w;
