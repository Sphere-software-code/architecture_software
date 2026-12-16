-- The flow of work, linked end to end: to-dos finish tasks (migration 004), data does to-dos (009), and now
--   1. tasks move their stage: a stage starts when its first task starts and is done when its last task is done;
--      a stage that has tasks can't be marked done by hand while any of them is open;
--   2. problems belong to the task that fixes them: that task can't be done while they are open, and problems found
--      on a snag visit go to the project's snag task by themselves.
-- Nothing already saved is changed here: stages set by hand keep their status until one of their tasks moves.

-- ---------------------------------------------------------------- 1. stages follow their tasks

/** Move a project's stage on from its tasks (not cancelled): in progress once one has started, done once all are done. */
CREATE FUNCTION project_stage_follow_tasks(p_project bigint, p_stage bigint) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  v_total    integer;
  v_started  integer;
  v_finished integer;
  v_first    date;
  v_last     date;
  v_now      text;
  v_new      text;
  v_today    date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  IF p_stage IS NULL THEN RETURN; END IF;
  SELECT count(*), count(*) FILTER (WHERE status IN ('in_progress', 'done', 'verified')), count(*) FILTER (WHERE status IN ('done', 'verified')),
         min(actual_start), max(actual_end)
    INTO v_total, v_started, v_finished, v_first, v_last
    FROM task WHERE project_id = p_project AND stage_id = p_stage AND status <> 'cancelled';
  IF v_total = 0 OR v_started = 0 THEN RETURN; END IF;        -- nothing under way: the stage stays as planned
  v_new := CASE WHEN v_finished = v_total THEN 'done' ELSE 'in_progress' END;

  SELECT status INTO v_now FROM project_stage WHERE project_id = p_project AND stage_id = p_stage FOR UPDATE;
  IF v_now = 'skipped' OR v_now = v_new THEN RETURN; END IF;   -- skipped is the studio's call; no change, no write

  v_first := coalesce(v_first, v_today);
  INSERT INTO project_stage (project_id, stage_id, status, actual_start, actual_end)
  VALUES (p_project, p_stage, v_new, v_first, CASE WHEN v_new = 'done' THEN greatest(coalesce(v_last, v_today), v_first) END)
  ON CONFLICT (project_id, stage_id) DO UPDATE
     SET status       = EXCLUDED.status,
         actual_start = coalesce(project_stage.actual_start, EXCLUDED.actual_start),
         actual_end   = CASE WHEN EXCLUDED.status = 'done'
                             THEN greatest(EXCLUDED.actual_end, coalesce(project_stage.actual_start, EXCLUDED.actual_start)) END;
END $$;

CREATE FUNCTION task_moves_stage() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    PERFORM project_stage_follow_tasks(OLD.project_id, OLD.stage_id);
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') AND (TG_OP = 'INSERT' OR NEW.stage_id IS DISTINCT FROM OLD.stage_id OR NEW.status IS DISTINCT FROM OLD.status) THEN
    PERFORM project_stage_follow_tasks(NEW.project_id, NEW.stage_id);
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER task_moves_stage AFTER INSERT OR DELETE OR UPDATE OF status, stage_id ON task
  FOR EACH ROW EXECUTE FUNCTION task_moves_stage();

/** By hand: a stage that has tasks is done when they are, not before. Starting or skipping it by hand stays allowed. */
CREATE FUNCTION project_stage_done_gate() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_open  integer;
  v_name  text;
BEGIN
  IF NEW.status <> 'done' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'done' THEN RETURN NEW; END IF;
  -- An INSERT that will become an UPDATE (the stages page saves every row with ON CONFLICT): judged on the UPDATE.
  IF TG_OP = 'INSERT' AND EXISTS (SELECT 1 FROM project_stage WHERE project_id = NEW.project_id AND stage_id = NEW.stage_id) THEN
    RETURN NEW;
  END IF;
  SELECT count(*) INTO v_open FROM task
   WHERE project_id = NEW.project_id AND stage_id = NEW.stage_id AND status NOT IN ('done', 'verified', 'cancelled');
  IF v_open > 0 THEN
    SELECT name INTO v_name FROM stage WHERE id = NEW.stage_id;
    RAISE EXCEPTION 'The % stage has % task% still open', v_name, v_open, CASE WHEN v_open = 1 THEN '' ELSE 's' END
      USING ERRCODE = 'check_violation',
            HINT = 'A stage with tasks is done when its last task is done: finish them on Tasks, or cancel the ones that no longer apply.';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER project_stage_done_gate BEFORE INSERT OR UPDATE OF status ON project_stage
  FOR EACH ROW EXECUTE FUNCTION project_stage_done_gate();

-- ---------------------------------------------------------------- 2. problems belong to the task that fixes them

/** A task can't be done (or verified) while problems given to it are still open. */
CREATE FUNCTION task_problems_gate() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_open integer;
BEGIN
  IF NEW.status IN ('done', 'verified') AND NEW.status IS DISTINCT FROM OLD.status THEN
    SELECT count(*) INTO v_open FROM observation WHERE task_id = NEW.id AND status IN ('open', 'in_progress');
    IF v_open > 0 THEN
      RAISE EXCEPTION 'Task #% % has % problem% still open', NEW.task_no, NEW.name, v_open, CASE WHEN v_open = 1 THEN '' ELSE 's' END
        USING ERRCODE = 'check_violation',
              HINT = 'Mark them resolved (or won''t fix) on Problems, then finish the task.';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER task_problems_gate BEFORE UPDATE OF status ON task
  FOR EACH ROW EXECUTE FUNCTION task_problems_gate();

/** Problems found on a snag visit go to the snag task: the open task with a to-do that needs a snag visit. */
CREATE FUNCTION observation_snag_task() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.task_id IS NULL AND EXISTS (SELECT 1 FROM site_visit v WHERE v.id = NEW.site_visit_id AND v.purpose = 'snag') THEN
    NEW.task_id := (SELECT t.id FROM task t
                     WHERE t.project_id = NEW.project_id AND t.status NOT IN ('done', 'verified', 'cancelled')
                       AND EXISTS (SELECT 1 FROM task_todo td WHERE td.task_id = t.id AND td.needs = 'snag_visit')
                     ORDER BY t.task_no DESC LIMIT 1);
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER observation_snag_task BEFORE INSERT ON observation
  FOR EACH ROW EXECUTE FUNCTION observation_snag_task();

/** An open problem can't be given to a task that is already finished: it would be done with the problem still open. */
CREATE FUNCTION observation_task_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  t task;
BEGIN
  IF NEW.task_id IS NULL OR NEW.status NOT IN ('open', 'in_progress') THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.task_id IS NOT DISTINCT FROM OLD.task_id THEN RETURN NEW; END IF;
  SELECT * INTO t FROM task WHERE id = NEW.task_id;
  IF t.status IN ('done', 'verified', 'cancelled') THEN
    RAISE EXCEPTION 'Task #% % is %, so it can''t take an open problem', t.task_no, t.name, t.status
      USING ERRCODE = 'check_violation',
            HINT = 'Pick a task that is still open, or add a new task for the fix.';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER observation_task_check BEFORE INSERT OR UPDATE OF task_id ON observation
  FOR EACH ROW EXECUTE FUNCTION observation_task_check();

CREATE INDEX observation_task_open_idx ON observation (task_id) WHERE task_id IS NOT NULL AND status IN ('open', 'in_progress');
