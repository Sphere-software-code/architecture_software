-- Professional wording for assignment alerts (12-16): "Aditya Kapoor assigned you #12 Demolition" and "... assigned you
-- to-dos on #12 Demolition", in place of "gave you". Same functions as migration 007 with only the words changed; the
-- alerts already sent are reworded the same way so old and new read alike.
CREATE OR REPLACE FUNCTION task_tell_new_owner() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.owner_person_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.owner_person_id IS DISTINCT FROM OLD.owner_person_id)
     AND NEW.owner_person_id IS DISTINCT FROM current_actor()
     AND NEW.status NOT IN ('done', 'verified', 'cancelled') THEN
    INSERT INTO notification (project_id, person_id, kind, title, body, task_id)
    SELECT NEW.project_id, NEW.owner_person_id, 'assigned',
           actor_name() || ' assigned you #' || NEW.task_no || ' ' || NEW.name, p.name, NEW.id
      FROM project p WHERE p.id = NEW.project_id;
  END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION task_todo_tell_person() RETURNS trigger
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
  -- One alert per person, task and transaction, however many to-dos were assigned.
  IF EXISTS (SELECT 1 FROM notification WHERE person_id = NEW.person_id AND task_id = NEW.task_id
              AND kind = 'assigned' AND created_at = now()) THEN
    RETURN NULL;
  END IF;
  INSERT INTO notification (project_id, person_id, kind, title, body, task_id)
  VALUES (NEW.project_id, NEW.person_id, 'assigned',
          actor_name() || ' assigned you to-dos on #' || t.task_no || ' ' || t.name, NEW.text, t.id);
  RETURN NULL;
END $$;

UPDATE notification SET title = replace(title, ' gave you ', ' assigned you ')
 WHERE kind = 'assigned' AND title LIKE '% gave you %';
