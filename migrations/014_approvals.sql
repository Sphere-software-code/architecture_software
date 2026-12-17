-- Approvals: a client's (or a studio member's) answer to a sign-off, kept on the project.
--
-- The approval table has been here since 001. This adds what makes it work:
--   1. A note when asking, who recorded the answer, and length limits.
--   2. An answer is final: once an approval is approved, rejected, sent back with changes or withdrawn, it doesn't
--      change. For a new round, ask again (the newest one counts).
--   3. The client sign-off steps (task_template.needs_approval) can't be completed until their newest approval is
--      approved. Neither can any other task that has an approval asked for it.
--   4. To-dos never trip over this: ticking the last to-do of a task still waiting on its approval leaves the task in
--      progress, and the approval finishes it when it is approved.
--   5. A drawing revision asked about goes from Draft to For review; approved, it is marked Approved.
--   6. Notifications: the approver (a studio member) when asked; whoever asked when the answer is recorded.

ALTER TABLE approval
  ADD COLUMN notes text,
  ADD COLUMN decided_by_person_id bigint REFERENCES person,
  ADD CONSTRAINT approval_title_length    CHECK (length(title) <= 200),
  ADD CONSTRAINT approval_notes_length    CHECK (length(notes) <= 2000),
  ADD CONSTRAINT approval_decision_length CHECK (length(decision_note) <= 2000);
COMMENT ON COLUMN approval.notes IS 'When asking: what was sent and how (e.g. layout PDF on WhatsApp)';
COMMENT ON COLUMN approval.decided_by_person_id IS 'Who recorded the answer (the approver themselves, or whoever heard it from the client)';

CREATE INDEX approval_task_idx ON approval (task_id) WHERE task_id IS NOT NULL;
CREATE INDEX approval_pending_idx ON approval (project_id) WHERE status = 'pending';

ALTER TABLE task_template ADD COLUMN needs_approval boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN task_template.needs_approval IS 'A sign-off step: tasks made from it are completed only once their approval is approved';
-- The client sign-offs of the full template (also in seeds/006, for a new database).
UPDATE task_template SET needs_approval = true WHERE template_set = 'residential_interior_full' AND step_no IN (4, 6, 9, 31);

-- ---------------------------------------------------------------- 3. the sign-off gate

/** Why this task can't be completed yet for want of an approval; null when no approval stops it. */
CREATE FUNCTION task_approval_problem(p_task bigint) RETURNS text
LANGUAGE sql STABLE AS $$
  WITH latest AS (
    SELECT a.title, a.status FROM approval a
     WHERE a.task_id = p_task AND a.status <> 'withdrawn'
     ORDER BY a.requested_at DESC, a.id DESC LIMIT 1)
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM latest WHERE status = 'approved') THEN NULL
    WHEN EXISTS (SELECT 1 FROM latest) THEN
      (SELECT format('its approval "%s" %s', title, CASE status WHEN 'pending' THEN 'is still waiting for an answer'
                                                               WHEN 'changes_requested' THEN 'came back with changes requested'
                                                               ELSE 'was rejected' END) FROM latest)
    WHEN EXISTS (SELECT 1 FROM task t JOIN task_template tt ON tt.id = t.task_template_id WHERE t.id = p_task AND tt.needs_approval)
      THEN 'it is a sign-off step and no approval has been asked for yet'
  END
$$;

CREATE FUNCTION task_approval_gate() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_why text;
BEGIN
  IF NEW.status IN ('done', 'verified') AND OLD.status NOT IN ('done', 'verified') THEN
    v_why := task_approval_problem(NEW.id);
    IF v_why IS NOT NULL THEN
      RAISE EXCEPTION 'Task #% % can''t be completed yet: %', NEW.task_no, NEW.name, v_why
        USING ERRCODE = 'check_violation',
              HINT = 'Ask for it, or record the answer, on Approvals. Once it is approved, the task can be completed.';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER task_approval_gate BEFORE UPDATE OF status ON task
  FOR EACH ROW EXECUTE FUNCTION task_approval_gate();

-- ---------------------------------------------------------------- 4. to-dos: the last tick waits for the approval

-- As in 004, with one change: all to-dos ticked finishes the task only when no approval stops it (otherwise the task
-- stays in progress and approval_follow_up finishes it once approved).
CREATE OR REPLACE FUNCTION task_todo_move_task() RETURNS trigger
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
  IF v_done = v_total AND v_status <> 'done' AND task_approval_problem(v_task_id) IS NULL THEN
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

-- ---------------------------------------------------------------- 1, 2. asking and answering

CREATE FUNCTION approval_check() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status <> 'pending' THEN
    IF NEW IS DISTINCT FROM OLD THEN
      RAISE EXCEPTION 'This approval was already % on %, so it can''t change', replace(OLD.status, '_', ' '),
            to_char(OLD.decided_at AT TIME ZONE 'Asia/Kolkata', 'FMDD Mon YYYY')
        USING ERRCODE = 'check_violation', HINT = 'For a new answer, ask for approval again.';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.requested_by_person_id := coalesce(NEW.requested_by_person_id, current_actor());
  END IF;
  IF NEW.status <> 'pending' THEN
    NEW.decided_at := coalesce(NEW.decided_at, now());
    NEW.decided_by_person_id := coalesce(NEW.decided_by_person_id, current_actor());
    IF NEW.decided_at > now() + interval '1 minute' THEN
      RAISE EXCEPTION 'The answer can''t be dated in the future' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.decided_at < NEW.requested_at - interval '12 hours' THEN
      RAISE EXCEPTION 'The answer can''t be dated before the approval was asked for' USING ERRCODE = 'check_violation',
        HINT = 'Change the "Asked on" date if it was asked for earlier.';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER approval_check BEFORE INSERT OR UPDATE ON approval
  FOR EACH ROW EXECUTE FUNCTION approval_check();

-- ---------------------------------------------------------------- 4, 5, 6. what follows an ask or an answer

CREATE FUNCTION approval_follow_up() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_asked    boolean := TG_OP = 'INSERT';
  v_answered boolean := NEW.status <> 'pending' AND (TG_OP = 'INSERT' OR OLD.status = 'pending');
  v_total    integer;
  v_done     integer;
BEGIN
  IF v_asked THEN
    INSERT INTO activity_log (project_id, entity_type, entity_id, action, old_value, new_value, actor_person_id)
    VALUES (NEW.project_id, 'approval', NEW.id, 'asked', NULL,
            jsonb_build_object('title', NEW.title, 'task_id', NEW.task_id, 'drawing_revision_id', NEW.drawing_revision_id), current_actor());
    IF NEW.status = 'pending' AND NEW.approver_kind = 'person' AND NEW.approver_person_id IS DISTINCT FROM current_actor() THEN
      INSERT INTO notification (project_id, person_id, kind, title, body, task_id, approval_id)
      VALUES (NEW.project_id, NEW.approver_person_id, 'approval_requested', format('Approval needed: %s', NEW.title),
              (SELECT format('%s asked for your approval.', full_name) FROM person WHERE id = NEW.requested_by_person_id),
              NEW.task_id, NEW.id);
    END IF;
    IF NEW.status = 'pending' AND NEW.drawing_revision_id IS NOT NULL THEN
      UPDATE drawing_revision SET status = 'for_review' WHERE id = NEW.drawing_revision_id AND status = 'draft';
    END IF;
  END IF;

  IF v_answered THEN
    IF TG_OP = 'UPDATE' THEN
      INSERT INTO activity_log (project_id, entity_type, entity_id, action, old_value, new_value, actor_person_id)
      VALUES (NEW.project_id, 'approval', NEW.id, NEW.status, jsonb_build_object('status', OLD.status),
              jsonb_build_object('title', NEW.title, 'note', NEW.decision_note), current_actor());
    END IF;
    IF NEW.status <> 'withdrawn' AND NEW.requested_by_person_id IS NOT NULL AND NEW.requested_by_person_id IS DISTINCT FROM current_actor() THEN
      INSERT INTO notification (project_id, person_id, kind, title, body, task_id, approval_id)
      VALUES (NEW.project_id, NEW.requested_by_person_id, 'approval_decided',
              format('%s: %s', CASE NEW.status WHEN 'approved' THEN 'Approved' WHEN 'rejected' THEN 'Rejected' ELSE 'Changes requested' END, NEW.title),
              NEW.decision_note, NEW.task_id, NEW.id);
    END IF;
    IF NEW.status = 'approved' AND NEW.drawing_revision_id IS NOT NULL THEN
      UPDATE drawing_revision SET status = 'approved' WHERE id = NEW.drawing_revision_id AND status IN ('draft', 'for_review');
    END IF;
    -- Approved, and every to-do already ticked: the task finishes now. If another rule still stops it (an open
    -- problem, an unfinished prerequisite), it stays as it is and the answer is saved all the same.
    IF NEW.status = 'approved' AND NEW.task_id IS NOT NULL THEN
      SELECT count(*), count(done_at) INTO v_total, v_done FROM task_todo WHERE task_id = NEW.task_id;
      IF v_total > 0 AND v_done = v_total THEN
        BEGIN
          UPDATE task SET status = 'done',
                 actual_start = coalesce(actual_start, (now() AT TIME ZONE 'Asia/Kolkata')::date),
                 actual_end   = coalesce(actual_end, greatest((now() AT TIME ZONE 'Asia/Kolkata')::date, actual_start))
           WHERE id = NEW.task_id AND status IN ('planned', 'confirmed', 'in_progress');
        EXCEPTION WHEN check_violation THEN NULL;
        END;
      END IF;
    END IF;
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER approval_follow_up AFTER INSERT OR UPDATE OF status ON approval
  FOR EACH ROW EXECUTE FUNCTION approval_follow_up();
