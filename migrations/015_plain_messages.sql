-- Plain-English messages from the order-of-work rules (card #454). Wording only: every rule stays exactly as it was.
--
-- Before: "Task #3 Concept cannot move to in_progress: waiting on #2 Site survey (in_progress)"
-- After:  "Task #3 Concept can't start yet: it waits on #2 Site survey (In progress)"

/** A task status as the app shows it: 'in_progress' -> 'In progress'. */
CREATE FUNCTION status_text(p_status text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_status WHEN 'planned' THEN 'Planned' WHEN 'confirmed' THEN 'Confirmed' WHEN 'in_progress' THEN 'In progress'
                       WHEN 'done' THEN 'Done' WHEN 'verified' THEN 'Verified' WHEN 'cancelled' THEN 'Cancelled'
                       ELSE initcap(replace(p_status, '_', ' ')) END
$$;

-- '#2 Site survey (In progress)': used in the messages below and in the vendor-trade messages.
CREATE OR REPLACE FUNCTION task_label(t task) RETURNS text
LANGUAGE sql STABLE AS $$ SELECT format('#%s %s (%s)', t.task_no, t.name, status_text(t.status)) $$;

-- As in 002, with the messages reworded.
CREATE OR REPLACE FUNCTION task_status_gate() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  blockers   text;
  dependents text;
  n          integer;
BEGIN
  -- Moving forward: every prerequisite must be finished.
  IF task_status_started(NEW.status) THEN
    -- Lock the prerequisites so nobody reopens one while this change commits.
    PERFORM 1 FROM task p JOIN task_dependency d ON d.depends_on_task_id = p.id
     WHERE d.task_id = NEW.id FOR SHARE OF p;
    SELECT string_agg(task_label(p), ', ' ORDER BY p.task_no), count(*) INTO blockers, n
      FROM task_dependency d JOIN task p ON p.id = d.depends_on_task_id
     WHERE d.task_id = NEW.id AND NOT task_status_finished(p.status);
    IF blockers IS NOT NULL THEN
      RAISE EXCEPTION 'Task #% % %: it waits on %', NEW.task_no, NEW.name,
            CASE WHEN NEW.status IN ('done', 'verified') THEN 'can''t be completed yet' ELSE 'can''t start yet' END, blockers
        USING ERRCODE = 'check_violation',
              HINT = CASE WHEN n = 1 THEN 'Complete or cancel that task first.' ELSE 'Complete or cancel those tasks first.' END;
    END IF;
  END IF;

  -- Reopening a finished task: nothing that depends on it may have started already.
  IF task_status_finished(OLD.status) AND NOT task_status_finished(NEW.status) THEN
    SELECT string_agg(task_label(t), ', ' ORDER BY t.task_no) INTO dependents
      FROM task_dependency d JOIN task t ON t.id = d.task_id
     WHERE d.depends_on_task_id = NEW.id AND task_status_started(t.status);
    IF dependents IS NOT NULL THEN
      RAISE EXCEPTION 'Task #% % can''t move back to %: tasks that depend on it have already started: %',
        NEW.task_no, NEW.name, status_text(NEW.status), dependents
        USING ERRCODE = 'check_violation',
              HINT = 'Add a new task (for example a snag fix) instead of reopening this one.';
    END IF;
  END IF;

  IF NEW.status IN ('done','verified') AND NEW.done_at IS NULL THEN NEW.done_at := now(); END IF;
  IF NEW.status = 'verified' AND NEW.verified_at IS NULL THEN NEW.verified_at := now(); END IF;
  RETURN NEW;
END $$;

-- As in 002, with the messages reworded.
CREATE OR REPLACE FUNCTION task_dependency_check() RETURNS trigger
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
    RAISE EXCEPTION 'These tasks would wait on each other in a loop: %',
      (SELECT string_agg(format('#%s %s', x.task_no, x.name), ' needs ' ORDER BY o.n)
         FROM unnest(NEW.task_id || cycle) WITH ORDINALITY AS o(id, n) JOIN task x ON x.id = o.id)
      USING ERRCODE = 'check_violation', HINT = 'Leave out one of the links.';
  END IF;

  -- Rule 2: a task already past 'planned' can't gain an unfinished prerequisite.
  IF task_status_started(t.status) AND NOT task_status_finished(p.status) THEN
    RAISE EXCEPTION 'Task #% % is already %, so it can''t get the unfinished prerequisite %',
      t.task_no, t.name, lower(status_text(t.status)), task_label(p)
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

-- As in 004, with the message reworded.
CREATE OR REPLACE FUNCTION task_todo_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  t task;
BEGIN
  SELECT * INTO t FROM task WHERE id = NEW.task_id;
  IF t.status IN ('verified', 'cancelled') THEN
    RAISE EXCEPTION 'Task #% % is %, so its to-dos can''t change', t.task_no, t.name, lower(status_text(t.status))
      USING ERRCODE = 'check_violation',
            HINT = 'Move the task back to In progress first, or add a new task.';
  END IF;
  IF NEW.done_at IS NOT NULL AND (TG_OP = 'INSERT' OR OLD.done_at IS NULL) THEN
    NEW.done_by_person_id := coalesce(NEW.done_by_person_id, current_actor());
  ELSIF NEW.done_at IS NULL THEN
    NEW.done_by_person_id := NULL;
  END IF;
  RETURN NEW;
END $$;
