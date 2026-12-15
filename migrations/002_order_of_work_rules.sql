-- 002_order_of_work_rules.sql
-- Phase 2: the order-of-work rules, enforced in the database.
-- (Rule 1, same-project links, is already in 001 as composite FKs on (project_id, id).)
--
--   2. A task can't go to confirmed / in_progress / done / verified while a prerequisite is unfinished;
--      an unfinished prerequisite can't be added to a task that is already past 'planned';
--      a finished prerequisite can't be reopened while a task that depends on it is past 'planned'.
--   3. No dependency cycles, for tasks and for templates.
--   4. A vendor on a task must have the task's trade in vendor_trade.
--   5. When a task finishes, the owner of every task it unblocked gets a notification.
--   6. Only one issued_for_construction revision per drawing.
--   7. Every task status change goes to activity_log.
--   8. create_tasks_from_templates(project_id, template_set).

-- ---------------------------------------------------------------- small helpers

-- 'Finished' = no longer holds anything up.
CREATE FUNCTION task_status_finished(status text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$ SELECT status IN ('done','verified','cancelled') $$;

-- 'Past planned' = work has been committed to or done.
CREATE FUNCTION task_status_started(status text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$ SELECT status IN ('confirmed','in_progress','done','verified') $$;

CREATE FUNCTION task_label(t task) RETURNS text
LANGUAGE sql STABLE AS $$ SELECT format('#%s %s (%s)', t.task_no, t.name, t.status) $$;

-- Who is acting: scripts run  SET LOCAL app.person_id = '<id>'  in their transaction.
CREATE FUNCTION current_actor() RETURNS bigint
LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.person_id', true), '')::bigint $$;

-- One lock per project for anything that changes the dependency graph, so two sessions
-- can't each add half of a cycle at the same time.
CREATE FUNCTION lock_task_graph(p_project_id bigint) RETURNS void
LANGUAGE sql AS $$ SELECT pg_advisory_xact_lock(hashtextextended('architecture_software.task_graph:' || p_project_id, 0)) $$;

-- ---------------------------------------------------------------- task numbering

-- task_no may be left out: it becomes the next number in the project.
CREATE FUNCTION task_assign_number() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.task_no IS NULL THEN
    PERFORM lock_task_graph(NEW.project_id);
    SELECT coalesce(max(task_no), 0) + 1 INTO NEW.task_no FROM task WHERE project_id = NEW.project_id;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER task_assign_number BEFORE INSERT ON task
FOR EACH ROW EXECUTE FUNCTION task_assign_number();

-- ---------------------------------------------------------------- rule 2: status gating

CREATE FUNCTION task_status_gate() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  blockers   text;
  dependents text;
BEGIN
  -- Moving forward: every prerequisite must be finished.
  IF task_status_started(NEW.status) THEN
    -- Lock the prerequisites so nobody reopens one while this change commits.
    PERFORM 1 FROM task p JOIN task_dependency d ON d.depends_on_task_id = p.id
     WHERE d.task_id = NEW.id FOR SHARE OF p;
    SELECT string_agg(task_label(p), ', ' ORDER BY p.task_no) INTO blockers
      FROM task_dependency d JOIN task p ON p.id = d.depends_on_task_id
     WHERE d.task_id = NEW.id AND NOT task_status_finished(p.status);
    IF blockers IS NOT NULL THEN
      RAISE EXCEPTION 'Task #% % cannot move to %: waiting on %', NEW.task_no, NEW.name, NEW.status, blockers
        USING ERRCODE = 'check_violation',
              HINT = 'Finish (done/verified) or cancel those tasks first.';
    END IF;
  END IF;

  -- Reopening a finished task: nothing that depends on it may have started already.
  IF task_status_finished(OLD.status) AND NOT task_status_finished(NEW.status) THEN
    SELECT string_agg(task_label(t), ', ' ORDER BY t.task_no) INTO dependents
      FROM task_dependency d JOIN task t ON t.id = d.task_id
     WHERE d.depends_on_task_id = NEW.id AND task_status_started(t.status);
    IF dependents IS NOT NULL THEN
      RAISE EXCEPTION 'Task #% % cannot go back to %: these tasks depending on it have already started: %',
        NEW.task_no, NEW.name, NEW.status, dependents
        USING ERRCODE = 'check_violation',
              HINT = 'Add a new task (e.g. a snag fix) instead of reopening this one.';
    END IF;
  END IF;

  IF NEW.status IN ('done','verified') AND NEW.done_at IS NULL THEN NEW.done_at := now(); END IF;
  IF NEW.status = 'verified' AND NEW.verified_at IS NULL THEN NEW.verified_at := now(); END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER task_status_gate BEFORE UPDATE OF status ON task
FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
EXECUTE FUNCTION task_status_gate();

-- A task created directly as confirmed/done has no prerequisites yet, so inserts need no gate;
-- prerequisites added afterwards are checked here.

-- ---------------------------------------------------------------- rules 2 + 3: adding dependencies

CREATE FUNCTION task_dependency_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  t     task;
  p     task;
  cycle bigint[];
BEGIN
  PERFORM lock_task_graph(NEW.project_id);
  SELECT * INTO t FROM task WHERE id = NEW.task_id FOR SHARE;
  SELECT * INTO p FROM task WHERE id = NEW.depends_on_task_id FOR SHARE;

  -- Rule 3: walk p's prerequisites; reaching t means the new link closes a loop.
  WITH RECURSIVE up(id, path) AS (
    SELECT NEW.depends_on_task_id, ARRAY[NEW.depends_on_task_id]
    UNION ALL
    SELECT d.depends_on_task_id, up.path || d.depends_on_task_id
      FROM task_dependency d JOIN up ON d.task_id = up.id
     WHERE NOT d.depends_on_task_id = ANY (up.path)
  )
  SELECT path INTO cycle FROM up WHERE id = NEW.task_id LIMIT 1;
  IF cycle IS NOT NULL THEN
    RAISE EXCEPTION 'Dependency would create a cycle: %',
      (SELECT string_agg(format('#%s %s', x.task_no, x.name), ' needs ' ORDER BY o.n)
         FROM unnest(NEW.task_id || cycle) WITH ORDINALITY AS o(id, n) JOIN task x ON x.id = o.id)
      USING ERRCODE = 'check_violation';
  END IF;

  -- Rule 2: a task already past 'planned' can't gain an unfinished prerequisite.
  IF task_status_started(t.status) AND NOT task_status_finished(p.status) THEN
    RAISE EXCEPTION 'Task % is already %, so it cannot get the unfinished prerequisite %',
      task_label(t), t.status, task_label(p)
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER task_dependency_check BEFORE INSERT OR UPDATE ON task_dependency
FOR EACH ROW EXECUTE FUNCTION task_dependency_check();

-- Rule 3 for templates.
CREATE FUNCTION task_template_dependency_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE cycle bigint[];
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('architecture_software.template_graph:' || NEW.template_set, 0));
  WITH RECURSIVE up(id, path) AS (
    SELECT NEW.depends_on_template_id, ARRAY[NEW.depends_on_template_id]
    UNION ALL
    SELECT d.depends_on_template_id, up.path || d.depends_on_template_id
      FROM task_template_dependency d JOIN up ON d.task_template_id = up.id
     WHERE NOT d.depends_on_template_id = ANY (up.path)
  )
  SELECT path INTO cycle FROM up WHERE id = NEW.task_template_id LIMIT 1;
  IF cycle IS NOT NULL THEN
    RAISE EXCEPTION 'Template dependency would create a cycle in %: %', NEW.template_set,
      (SELECT string_agg(format('step %s %s', x.step_no, x.name), ' needs ' ORDER BY o.n)
         FROM unnest(NEW.task_template_id || cycle) WITH ORDINALITY AS o(id, n) JOIN task_template x ON x.id = o.id)
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER task_template_dependency_check BEFORE INSERT OR UPDATE ON task_template_dependency
FOR EACH ROW EXECUTE FUNCTION task_template_dependency_check();

-- ---------------------------------------------------------------- rule 4: vendor must have the trade

CREATE FUNCTION vendor_trade_problem(p_vendor_id bigint, p_task_id bigint) RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT format('Vendor "%s" is not set up for trade "%s" (no vendor_trade row), so it cannot work on task %s',
                v.name, tr.name, task_label(t))
    FROM task t JOIN trade tr ON tr.id = t.trade_id, vendor v
   WHERE t.id = p_task_id AND v.id = p_vendor_id
     AND NOT EXISTS (SELECT 1 FROM vendor_trade vt WHERE vt.vendor_id = v.id AND vt.trade_id = t.trade_id)
$$;

CREATE FUNCTION task_participant_vendor_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE problem text;
BEGIN
  IF NEW.vendor_id IS NOT NULL THEN
    problem := vendor_trade_problem(NEW.vendor_id, NEW.task_id);
    IF problem IS NOT NULL THEN
      RAISE EXCEPTION '%', problem USING ERRCODE = 'check_violation',
        HINT = 'Add the trade to the vendor in vendor_trade, or pick another vendor.';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER task_participant_vendor_check BEFORE INSERT OR UPDATE ON task_participant
FOR EACH ROW EXECUTE FUNCTION task_participant_vendor_check();

-- Changing a task's trade re-checks the vendors already on it.
CREATE FUNCTION task_trade_change_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE problem text;
BEGIN
  SELECT vendor_trade_problem(tp.vendor_id, NEW.id) INTO problem
    FROM task_participant tp
   WHERE tp.task_id = NEW.id AND tp.vendor_id IS NOT NULL
     AND vendor_trade_problem(tp.vendor_id, NEW.id) IS NOT NULL
   LIMIT 1;
  IF problem IS NOT NULL THEN
    RAISE EXCEPTION '%', problem USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER task_trade_change_check AFTER UPDATE OF trade_id ON task
FOR EACH ROW WHEN (OLD.trade_id IS DISTINCT FROM NEW.trade_id)
EXECUTE FUNCTION task_trade_change_check();

-- Removing a vendor's trade is refused while that vendor is on an open task of that trade.
CREATE FUNCTION vendor_trade_removal_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE open_tasks text;
BEGIN
  SELECT string_agg(task_label(t), ', ' ORDER BY t.project_id, t.task_no) INTO open_tasks
    FROM task_participant tp JOIN task t ON t.id = tp.task_id
   WHERE tp.vendor_id = OLD.vendor_id AND t.trade_id = OLD.trade_id AND NOT task_status_finished(t.status);
  IF open_tasks IS NOT NULL THEN
    RAISE EXCEPTION 'This vendor is still on open tasks of that trade: %', open_tasks
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
END $$;

CREATE TRIGGER vendor_trade_removal_check BEFORE DELETE OR UPDATE OF vendor_id, trade_id ON vendor_trade
FOR EACH ROW EXECUTE FUNCTION vendor_trade_removal_check();

-- ---------------------------------------------------------------- rule 5: notify on unblock

-- When a task becomes finished, every 'planned' task that now has no unfinished prerequisite
-- (and had this one as a prerequisite) is unblocked. Its owner is told; a task without an owner
-- notifies the project's current project leads instead.
CREATE FUNCTION task_notify_unblocked() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO notification (project_id, person_id, kind, title, body, task_id)
  SELECT t.project_id, r.person_id, 'task_unblocked',
         format('Task #%s %s can start', t.task_no, t.name),
         format('Its prerequisite #%s %s is now %s.', NEW.task_no, NEW.name, NEW.status),
         t.id
    FROM task_dependency d
    JOIN task t ON t.id = d.task_id
    CROSS JOIN LATERAL (
      SELECT t.owner_person_id AS person_id WHERE t.owner_person_id IS NOT NULL
      UNION
      SELECT pm.person_id FROM project_member pm
       WHERE t.owner_person_id IS NULL AND pm.project_id = t.project_id
         AND pm.project_role = 'project_lead' AND pm.left_on IS NULL
    ) r
   WHERE d.depends_on_task_id = NEW.id
     AND t.status = 'planned'
     AND NOT EXISTS (SELECT 1 FROM task_dependency d2 JOIN task p ON p.id = d2.depends_on_task_id
                      WHERE d2.task_id = t.id AND NOT task_status_finished(p.status));
  RETURN NULL;
END $$;

CREATE TRIGGER task_notify_unblocked AFTER UPDATE OF status ON task
FOR EACH ROW WHEN (task_status_finished(NEW.status) AND NOT task_status_finished(OLD.status))
EXECUTE FUNCTION task_notify_unblocked();

-- ---------------------------------------------------------------- rule 6: one IFC revision per drawing

CREATE UNIQUE INDEX drawing_revision_one_ifc ON drawing_revision (drawing_id)
  WHERE status = 'issued_for_construction';

-- Friendlier message than the index's, plus issued_at filled in.
CREATE FUNCTION drawing_revision_ifc_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE current_ifc text;
BEGIN
  IF NEW.status = 'issued_for_construction' THEN
    SELECT format('%s rev %s', d.number, r.revision_code) INTO current_ifc
      FROM drawing_revision r JOIN drawing d ON d.id = r.drawing_id
     WHERE r.drawing_id = NEW.drawing_id AND r.status = 'issued_for_construction' AND r.id <> NEW.id;
    IF current_ifc IS NOT NULL THEN
      RAISE EXCEPTION 'Drawing % is already issued for construction; only one revision per drawing can be',
        current_ifc
        USING ERRCODE = 'unique_violation',
              HINT = 'Use SELECT issue_for_construction(<revision id>), which supersedes the old one.';
    END IF;
    NEW.issued_at := coalesce(NEW.issued_at, now());
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER drawing_revision_ifc_check BEFORE INSERT OR UPDATE OF status ON drawing_revision
FOR EACH ROW EXECUTE FUNCTION drawing_revision_ifc_check();

-- Issue a revision for construction, marking the drawing's current IFC revision superseded.
CREATE FUNCTION issue_for_construction(p_revision_id bigint) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE v_drawing_id bigint;
BEGIN
  SELECT drawing_id INTO v_drawing_id FROM drawing_revision WHERE id = p_revision_id;
  IF v_drawing_id IS NULL THEN
    RAISE EXCEPTION 'No drawing revision %', p_revision_id USING ERRCODE = 'no_data_found';
  END IF;
  PERFORM 1 FROM drawing WHERE id = v_drawing_id FOR UPDATE;
  UPDATE drawing_revision SET status = 'superseded'
   WHERE drawing_id = v_drawing_id AND status = 'issued_for_construction' AND id <> p_revision_id;
  UPDATE drawing_revision SET status = 'issued_for_construction', issued_at = now()
   WHERE id = p_revision_id;
END $$;

-- ---------------------------------------------------------------- rule 7: task status history

CREATE FUNCTION task_log_status() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO activity_log (project_id, entity_type, entity_id, action, old_value, new_value, actor_person_id)
  VALUES (NEW.project_id, 'task', NEW.id,
          CASE TG_OP WHEN 'INSERT' THEN 'created' ELSE 'status_changed' END,
          CASE TG_OP WHEN 'UPDATE' THEN jsonb_build_object('status', OLD.status) END,
          jsonb_build_object('status', NEW.status, 'task_no', NEW.task_no, 'name', NEW.name),
          current_actor());
  RETURN NULL;
END $$;

CREATE TRIGGER task_log_created AFTER INSERT ON task
FOR EACH ROW EXECUTE FUNCTION task_log_status();

CREATE TRIGGER task_log_status_change AFTER UPDATE OF status ON task
FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
EXECUTE FUNCTION task_log_status();

-- ---------------------------------------------------------------- rule 8: tasks from templates

-- Copies a template set's steps and prerequisites into a project. Task numbers continue after any
-- tasks the project already has. Refuses to copy the same set into a project twice.
-- Returns the number of tasks created.
CREATE FUNCTION create_tasks_from_templates(p_project_id bigint, p_template_set text) RETURNS integer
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

  RETURN v_count;
END $$;

-- ---------------------------------------------------------------- task board view

-- One row per task: what it waits on, who is on it, and whether it can start.
CREATE VIEW task_board AS
SELECT t.project_id, t.id AS task_id, t.task_no, t.name, t.status,
       tr.name AS trade, st.name AS stage, owner.full_name AS owner,
       w.waiting_on,
       (w.waiting_on IS NULL AND t.status = 'planned') AS ready_to_start,
       (SELECT string_agg(coalesce(v.name, pp.full_name) || ' (' || tp.role || ')', ', ' ORDER BY tp.role, tp.id)
          FROM task_participant tp
          LEFT JOIN vendor v  ON v.id = tp.vendor_id
          LEFT JOIN person pp ON pp.id = tp.person_id
         WHERE tp.task_id = t.id) AS people,
       t.planned_start, t.planned_end
  FROM task t
  LEFT JOIN trade  tr    ON tr.id = t.trade_id
  LEFT JOIN stage  st    ON st.id = t.stage_id
  LEFT JOIN person owner ON owner.id = t.owner_person_id
  CROSS JOIN LATERAL (
    SELECT string_agg(format('#%s %s', p.task_no, p.name), ', ' ORDER BY p.task_no) AS waiting_on
      FROM task_dependency d JOIN task p ON p.id = d.depends_on_task_id
     WHERE d.task_id = t.id AND NOT task_status_finished(p.status)
  ) w;
