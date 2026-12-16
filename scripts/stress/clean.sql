-- Empties everything scripts/stress/seed.sql and run.mjs made (the reference lists stay).
-- TEST DATABASE ONLY: refuses any database whose name doesn't end in _test.
\set ON_ERROR_STOP on
DO $$ BEGIN IF current_database() NOT LIKE '%\_test' THEN RAISE EXCEPTION 'refusing: % is not the test database', current_database(); END IF; END $$;
TRUNCATE activity_log, approval, task_todo, boq_item, client, drawing, drawing_revision, file, intake_batch, measurement, message, message_mention, notification, observation,
  observation_file, person, project, project_member, project_stage, site_visit, space, task, task_dependency, task_participant, vendor, vendor_brand, vendor_trade;
