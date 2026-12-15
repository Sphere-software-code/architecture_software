-- Throwaway data for scripts/stress/run.mjs: 60 projects, 4,800 tasks, names with quotes, Marathi and HTML in them.
-- TEST DATABASE ONLY: refuses any database whose name doesn't end in _test.
\set ON_ERROR_STOP on
DO $$ BEGIN IF current_database() NOT LIKE '%\_test' THEN RAISE EXCEPTION 'refusing: % is not the test database', current_database(); END IF; END $$;
BEGIN;
INSERT INTO person (full_name, role) SELECT r || ' ' || i, r FROM unnest(ARRAY['principal','project_lead','designer','site_supervisor','accounts']) r, generate_series(1,6) i;
INSERT INTO person (full_name, role) VALUES (repeat('Very long name ', 20), 'designer'), ('<script>alert("x")</script>', 'site_supervisor'),
  ('O''Brien & Sons "quoted"', 'project_lead'), ('प्रथमेश पाटील', 'site_supervisor');
INSERT INTO vendor (name) SELECT 'Stress vendor ' || i FROM generate_series(1,50) i;
INSERT INTO vendor (name) VALUES ('<img src=x onerror=alert(1)>');
INSERT INTO vendor_trade (vendor_id, trade_id, does_install) SELECT v.id, t.id, true FROM vendor v, trade t;
INSERT INTO project (code, name, project_type, city, status, target_handover_date)
SELECT 'ST-' || i, CASE i WHEN 1 THEN repeat('Long project name ', 15) WHEN 2 THEN '<script>alert(1)</script> flat' WHEN 3 THEN 'O''Brien "villa" & co' ELSE 'Stress project ' || i END,
  (ARRAY['residential','office','retail','hospitality','other'])[1 + i % 5], 'Pune', (ARRAY['active','active','active','enquiry','on_hold','completed'])[1 + i % 6], current_date + (i * 7 - 100)
FROM generate_series(1,60) i;
INSERT INTO project_member (project_id, person_id, project_role)
SELECT p.id, pe.id, pe.role FROM project p JOIN person pe ON pe.full_name IN (
  'project_lead ' || (1 + split_part(p.code,'-',2)::int % 6), 'designer ' || (1 + split_part(p.code,'-',2)::int % 6),
  'designer ' || (1 + (split_part(p.code,'-',2)::int + 1) % 6), 'site_supervisor ' || (1 + split_part(p.code,'-',2)::int % 6))
WHERE p.code LIKE 'ST-%';
INSERT INTO project_member (project_id, person_id, project_role)
SELECT p.id, pe.id, pe.role FROM project p, person pe WHERE p.code IN ('ST-1','ST-2','ST-3')
  AND (pe.full_name LIKE 'Very long%' OR pe.full_name LIKE '<script>%' OR pe.full_name LIKE 'O''Brien%' OR pe.full_name LIKE 'प्र%');
INSERT INTO project_stage (project_id, stage_id, status, planned_start, planned_end, actual_start, actual_end)
SELECT p.id, s.id, CASE WHEN s.sort_order <= 3 THEN 'done' WHEN s.sort_order = 4 THEN 'in_progress' ELSE 'not_started' END,
  current_date + (s.sort_order*14 - 60), current_date + (s.sort_order*14 - 47),
  CASE WHEN s.sort_order <= 4 THEN current_date + (s.sort_order*14 - 60) END, CASE WHEN s.sort_order <= 3 THEN current_date + (s.sort_order*14 - 47) END
FROM project p, stage s WHERE p.code LIKE 'ST-%';
INSERT INTO task (project_id, task_no, name, stage_id, trade_id, owner_person_id, status, planned_start, planned_end)
SELECT p.id, i, CASE WHEN i = 5 THEN '<b>bold?</b> & "quotes" task' WHEN i = 6 THEN repeat('Long task name ', 12) ELSE 'Stress task ' || i END,
  (SELECT id FROM stage WHERE sort_order = 1 + (i - 1) / 8), (SELECT id FROM trade ORDER BY id OFFSET (i % 15) LIMIT 1),
  (SELECT m.person_id FROM project_member m WHERE m.project_id = p.id ORDER BY m.person_id OFFSET (i % 4) LIMIT 1),
  CASE WHEN i <= 20 THEN 'done' WHEN i = 21 THEN 'in_progress' WHEN i = 79 THEN 'cancelled' ELSE 'planned' END,
  current_date + (i - 40), current_date + (i - 35)
FROM project p, generate_series(1,80) i WHERE p.code LIKE 'ST-%';
INSERT INTO task_dependency (project_id, task_id, depends_on_task_id)
SELECT a.project_id, a.id, b.id FROM task a JOIN task b ON b.project_id = a.project_id AND b.task_no = a.task_no - 1
JOIN project p ON p.id = a.project_id WHERE p.code LIKE 'ST-%' AND a.task_no % 10 <> 1;
INSERT INTO site_visit (project_id, visit_date, purpose) SELECT p.id, current_date - i*3, (ARRAY['survey','measurement','progress','quality_check','snag'])[i]
FROM project p, generate_series(1,5) i WHERE p.code LIKE 'ST-%';
INSERT INTO space (project_id, name) SELECT p.id, (ARRAY['Living','Dining','Kitchen','Master bed','Kids bed','Bath 1','Bath 2','<i>Balcony</i>'])[i]
FROM project p, generate_series(1,8) i WHERE p.code LIKE 'ST-%';
INSERT INTO observation (project_id, site_visit_id, space_id, category, severity, description, status)
SELECT v.project_id, v.id, (SELECT s.id FROM space s WHERE s.project_id = v.project_id ORDER BY s.id OFFSET (i % 8) LIMIT 1),
  (ARRAY['crack','damp_seepage','leak','electrical','plumbing'])[1 + (v.id + i) % 5], (ARRAY['low','medium','high','critical'])[1 + (v.id + i) % 4],
  CASE WHEN i = 1 THEN '<script>alert("obs")</script>' ELSE 'Stress problem ' || i END, (ARRAY['open','in_progress','resolved','wont_fix'])[1 + (v.id + i) % 4]
FROM site_visit v JOIN project p ON p.id = v.project_id, generate_series(1,2) i WHERE p.code LIKE 'ST-%';
INSERT INTO drawing (project_id, number, title, discipline) SELECT p.id, 'A-' || (100 + i), 'Stress drawing ' || i, (ARRAY['architectural','interior','furniture','electrical','lighting'])[1 + i % 5]
FROM project p, generate_series(1,15) i WHERE p.code LIKE 'ST-%';
INSERT INTO drawing_revision (project_id, drawing_id, revision_code, status)
SELECT d.project_id, d.id, 'R0', CASE WHEN d.id % 3 = 0 THEN 'issued_for_construction' ELSE 'for_review' END FROM drawing d JOIN project p ON p.id = d.project_id WHERE p.code LIKE 'ST-%';
INSERT INTO task_participant (project_id, task_id, role, vendor_id)
SELECT t.project_id, t.id, 'doer', (SELECT id FROM vendor WHERE name LIKE 'Stress vendor%' ORDER BY id OFFSET (t.task_no % 50) LIMIT 1)
FROM task t JOIN project p ON p.id = t.project_id WHERE p.code LIKE 'ST-%' AND t.task_no % 3 = 0 AND t.trade_id IS NOT NULL;
COMMIT;
SELECT 'people ' || count(*) FROM person UNION ALL SELECT 'projects ' || count(*) FROM project UNION ALL SELECT 'tasks ' || count(*) FROM task
UNION ALL SELECT 'deps ' || count(*) FROM task_dependency UNION ALL SELECT 'problems ' || count(*) FROM observation UNION ALL SELECT 'drawings ' || count(*) FROM drawing UNION ALL SELECT 'vendor jobs ' || count(*) FROM task_participant;
