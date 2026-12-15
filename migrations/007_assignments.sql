-- Giving out work (user, 12-15): "the owner or team lead can give out task to ppl". Whoever is given a task, or a
-- to-do on someone else's task, gets an alert, unless they gave it to themselves. Several to-dos given in one go
-- make one alert. Tasks copied from a template have no owner, so they alert nobody.

ALTER TABLE notification DROP CONSTRAINT notification_kind_check,
  ADD CONSTRAINT notification_kind_check
    CHECK (kind IN ('task_unblocked', 'approval_requested', 'approval_decided', 'message', 'system', 'assigned'));

CREATE FUNCTION actor_name() RETURNS text
LANGUAGE sql STABLE AS $$ SELECT coalesce((SELECT full_name FROM person WHERE id = current_actor()), 'Someone') $$;

CREATE FUNCTION task_tell_new_owner() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.owner_person_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.owner_person_id IS DISTINCT FROM OLD.owner_person_id)
     AND NEW.owner_person_id IS DISTINCT FROM current_actor()
     AND NEW.status NOT IN ('done', 'verified', 'cancelled') THEN
    INSERT INTO notification (project_id, person_id, kind, title, body, task_id)
    SELECT NEW.project_id, NEW.owner_person_id, 'assigned',
           actor_name() || ' gave you #' || NEW.task_no || ' ' || NEW.name, p.name, NEW.id
      FROM project p WHERE p.id = NEW.project_id;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER task_tell_new_owner AFTER INSERT OR UPDATE OF owner_person_id ON task
  FOR EACH ROW EXECUTE FUNCTION task_tell_new_owner();

CREATE FUNCTION task_todo_tell_person() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  t task;
BEGIN
  IF NEW.person_id IS NULL OR NEW.done_at IS NOT NULL OR NEW.person_id IS NOT DISTINCT FROM current_actor()
     OR (TG_OP = 'UPDATE' AND NEW.person_id IS NOT DISTINCT FROM OLD.person_id) THEN
    RETURN NULL;
  END IF;
  SELECT * INTO t FROM task WHERE id = NEW.task_id;
  IF NEW.person_id IS NOT DISTINCT FROM t.owner_person_id THEN RETURN NULL; END IF;
  -- One alert per person, task and transaction, however many to-dos were given.
  IF EXISTS (SELECT 1 FROM notification WHERE person_id = NEW.person_id AND task_id = NEW.task_id
              AND kind = 'assigned' AND created_at = now()) THEN
    RETURN NULL;
  END IF;
  INSERT INTO notification (project_id, person_id, kind, title, body, task_id)
  VALUES (NEW.project_id, NEW.person_id, 'assigned',
          actor_name() || ' gave you to-dos on #' || t.task_no || ' ' || t.name, NEW.text, t.id);
  RETURN NULL;
END $$;
CREATE TRIGGER task_todo_tell_person AFTER INSERT OR UPDATE OF person_id ON task_todo
  FOR EACH ROW EXECUTE FUNCTION task_todo_tell_person();
