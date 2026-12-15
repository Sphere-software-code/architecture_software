-- A template set can be retired when a better one replaces it. Tasks already copied from it keep their
-- link; a retired set is no longer offered for new projects (the database still copies it if asked).
ALTER TABLE task_template_set ADD COLUMN retired_on date;

COMMENT ON COLUMN task_template_set.retired_on IS 'When this set stopped being offered for new projects; null = in use';
