-- Communication between people (drafted 12-15 as 008, finished 12-16 as 011). The message table is from 001; this adds
-- the rules the Messages tab and the task page's conversation rely on:
--   * someone who writes as a studio person must be on the project's team, or see every project (owner, accounts);
--   * people a message is for ("tell") must be able to see the project, and each gets an alert;
--   * a message on a task also alerts the task's owner, unless they wrote it;
--   * an alert points back at its message (and goes when the message is deleted); the body has a length limit.
-- What a client or vendor said (a WhatsApp, an email, a call) is logged by a studio person: channel whatsapp, email or
-- call_note, sender_kind client / vendor / other, and logged_by_person_id.

ALTER TABLE message ADD CONSTRAINT message_body_length CHECK (length(body) <= 4000);
CREATE INDEX message_project_idx     ON message (project_id, sent_at DESC);
CREATE INDEX message_task_idx        ON message (task_id) WHERE task_id IS NOT NULL;
CREATE INDEX message_drawing_idx     ON message (drawing_id) WHERE drawing_id IS NOT NULL;
CREATE INDEX message_observation_idx ON message (observation_id) WHERE observation_id IS NOT NULL;

ALTER TABLE notification ADD COLUMN message_id bigint,
  ADD CONSTRAINT notification_message_fk FOREIGN KEY (project_id, message_id) REFERENCES message (project_id, id) ON DELETE CASCADE;
CREATE INDEX notification_message_idx ON notification (message_id) WHERE message_id IS NOT NULL;

-- Who logged it, when someone outside the studio said it (a client's WhatsApp, a vendor's call).
ALTER TABLE message ADD COLUMN logged_by_person_id bigint REFERENCES person;

CREATE TABLE message_mention (
  project_id  bigint NOT NULL,
  message_id  bigint NOT NULL,
  person_id   bigint NOT NULL REFERENCES person,
  PRIMARY KEY (message_id, person_id),
  FOREIGN KEY (project_id, message_id) REFERENCES message (project_id, id) ON DELETE CASCADE
);
COMMENT ON TABLE message_mention IS 'People a message is meant for; each gets an alert (migration 011)';

-- On the team now (not left), or a role that sees every project: the owner (principal) and accounts.
CREATE FUNCTION person_sees_project(p_project_id bigint, p_person_id bigint) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM project_member m WHERE m.project_id = p_project_id AND m.person_id = p_person_id AND m.left_on IS NULL)
      OR EXISTS (SELECT 1 FROM person pe WHERE pe.id = p_person_id AND pe.role IN ('principal', 'accounts') AND pe.is_active)
$$;

CREATE FUNCTION message_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_who bigint := coalesce(NEW.sender_person_id, NEW.logged_by_person_id);
BEGIN
  IF v_who IS NOT NULL AND NOT person_sees_project(NEW.project_id, v_who) THEN
    RAISE EXCEPTION '% is not on this project''s team', (SELECT full_name FROM person WHERE id = v_who)
      USING ERRCODE = 'check_violation', HINT = 'The project lead can add them on the Team tab.';
  END IF;
  IF NEW.sender_kind <> 'person' AND NEW.logged_by_person_id IS NULL THEN
    RAISE EXCEPTION 'A message from a client, vendor or anyone outside the studio needs the person who logged it'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER message_check BEFORE INSERT OR UPDATE ON message FOR EACH ROW EXECUTE FUNCTION message_check();

-- The alert's words: "Neha on #3 Site survey: <first words>".
CREATE FUNCTION message_alert(p_message message, p_person_id bigint, p_reason text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  v_from  text;
  v_about text;
BEGIN
  IF p_person_id = p_message.sender_person_id OR p_person_id = p_message.logged_by_person_id THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM notification WHERE message_id = p_message.id AND person_id = p_person_id) THEN RETURN; END IF;
  SELECT coalesce(pe.full_name, v.name, p_message.sender_name, 'Someone') INTO v_from
    FROM (SELECT 1) x LEFT JOIN person pe ON pe.id = p_message.sender_person_id LEFT JOIN vendor v ON v.id = p_message.sender_vendor_id;
  SELECT coalesce(
           (SELECT '#' || t.task_no || ' ' || t.name FROM task t WHERE t.id = p_message.task_id),
           (SELECT d.number || ' ' || d.title FROM drawing d WHERE d.id = p_message.drawing_id),
           (SELECT 'a problem: ' || left(o.description, 60) FROM observation o WHERE o.id = p_message.observation_id),
           (SELECT p.name FROM project p WHERE p.id = p_message.project_id)) INTO v_about;
  INSERT INTO notification (project_id, person_id, kind, title, body, task_id, message_id)
  VALUES (p_message.project_id, p_person_id, 'message',
          v_from || CASE p_reason WHEN 'owner' THEN ' wrote on ' ELSE ' to you, on ' END || v_about,
          left(p_message.body, 200), p_message.task_id, p_message.id);
END $$;

CREATE FUNCTION message_mention_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  m message;
BEGIN
  IF NOT person_sees_project(NEW.project_id, NEW.person_id) THEN
    RAISE EXCEPTION '% is not on this project''s team, so they can''t be told', (SELECT full_name FROM person WHERE id = NEW.person_id)
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO m FROM message WHERE id = NEW.message_id;
  PERFORM message_alert(m, NEW.person_id, 'mention');
  RETURN NEW;
END $$;
CREATE TRIGGER message_mention_check AFTER INSERT ON message_mention FOR EACH ROW EXECUTE FUNCTION message_mention_check();

-- A message on a task also tells its owner.
CREATE FUNCTION message_tell_task_owner() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_owner bigint;
BEGIN
  IF NEW.task_id IS NOT NULL THEN
    SELECT owner_person_id INTO v_owner FROM task WHERE id = NEW.task_id;
    IF v_owner IS NOT NULL THEN PERFORM message_alert(NEW, v_owner, 'owner'); END IF;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER message_tell_task_owner AFTER INSERT ON message FOR EACH ROW EXECUTE FUNCTION message_tell_task_owner();
