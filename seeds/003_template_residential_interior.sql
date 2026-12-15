-- Template set 'residential_interior': 18 steps and their prerequisites.
-- Order: services go in before ceilings and walls close, then boarding, then finishes.
-- AC depends on electrical: Daikin's standard install excludes electrical work, and the
-- customer must provide the power point / MCB.
-- Idempotent: steps are upserted by step_no; the set's dependencies are rebuilt from the list below.

INSERT INTO task_template_set (code, name, description) VALUES
  ('residential_interior', 'Residential interior: site work only (first version)', 'Survey, services, boarding, finishes, handover. Replaced by residential_interior_full on 2026-12-15')
ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, description = EXCLUDED.description;

INSERT INTO task_template (template_set, step_no, name, description, stage_id, trade_id)
SELECT 'residential_interior', s.step_no, s.name, s.description,
       (SELECT id FROM stage WHERE code = s.stage), (SELECT id FROM trade WHERE code = s.trade)
FROM (VALUES
  ( 1, 'Site survey & measurement',                     NULL::text,                                           'site_survey', NULL::text),
  ( 2, 'Demolition',                                     NULL,                                                 'execution',   'civil'),
  ( 3, 'Civil changes (walls, chasing)',                 NULL,                                                 'execution',   'civil'),
  ( 4, 'Plumbing first fix (concealed)',                 NULL,                                                 'execution',   'plumbing'),
  ( 5, 'Electrical first fix (conduits, wiring, points, DB)', 'Includes the AC power points and MCBs the AC installer needs.', 'execution', 'electrical'),
  ( 6, 'AC first fix (copper piping, drain)',            'Needs electrical first fix: AC installers do not do the power point / MCB.', 'execution', 'ac_hvac'),
  ( 7, 'Waterproofing wet areas',                        NULL,                                                 'execution',   'waterproofing'),
  ( 8, 'Flooring & wall tiling',                         NULL,                                                 'execution',   'tiling'),
  ( 9, 'False ceiling',                                  NULL,                                                 'execution',   'false_ceiling'),
  (10, 'Carpentry / modular furniture',                  NULL,                                                 'execution',   'carpentry'),
  (11, 'Painting',                                       NULL,                                                 'execution',   'painting'),
  (12, 'Electrical final fix (switches, lights)',        NULL,                                                 'execution',   'electrical'),
  (13, 'AC units install + commissioning',               NULL,                                                 'execution',   'ac_hvac'),
  (14, 'Sanitary fixtures',                              NULL,                                                 'execution',   'plumbing'),
  (15, 'Curtains & blinds',                              NULL,                                                 'execution',   'curtains_blinds'),
  (16, 'Deep clean',                                     NULL,                                                 'execution',   'cleaning'),
  (17, 'Snag list & fixes',                              NULL,                                                 'snags',       NULL),
  (18, 'Handover',                                       NULL,                                                 'handover',    NULL)
) AS s(step_no, name, description, stage, trade)
ON CONFLICT (template_set, step_no) DO UPDATE
  SET name = EXCLUDED.name, description = EXCLUDED.description,
      stage_id = EXCLUDED.stage_id, trade_id = EXCLUDED.trade_id;

DELETE FROM task_template_dependency WHERE template_set = 'residential_interior';

INSERT INTO task_template_dependency (template_set, task_template_id, depends_on_template_id)
SELECT 'residential_interior', t.id, p.id
FROM (VALUES
  (2,1), (3,2), (4,3), (5,3), (6,5), (7,4),
  (8,4), (8,5), (8,7),
  (9,5), (9,6),
  (10,5), (10,8),
  (11,9), (11,10),
  (12,11),
  (13,6), (13,11),
  (14,8), (14,11),
  (15,11),
  (16,12), (16,13), (16,14), (16,15),
  (17,16),
  (18,17)
) AS dep(step_no, needs_step_no)
JOIN task_template t ON t.template_set = 'residential_interior' AND t.step_no = dep.step_no
JOIN task_template p ON p.template_set = 'residential_interior' AND p.step_no = dep.needs_step_no;
