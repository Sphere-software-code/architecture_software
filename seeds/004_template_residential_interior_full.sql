-- Template set 'residential_interior_full': a home interior from brief to handover, 31 steps.
-- Built from the 2026-12-15 research (docs/RESEARCH.md):
--   * design first, with the client's sign-offs as steps: layout, design & materials, BOQ; site work starts
--     only once vendors have work orders, and from the drawings issued Good for Construction
--   * top-down, dirty before clean: false ceiling before flooring; putty & primer before the floor goes down
--   * a ponding test (24-48 h) after waterproofing, before any tiling
--   * sizes checked after tiling, before carpentry and modular units are cut
--   * paint in two coats: first coat before fittings, final coat after, so fixing them doesn't mark it
-- Optional work (AC, curtains) can be cancelled: cancelled counts as finished, and the steps after it
-- also wait on the step before it, so cancelling one never lets the next start early.
-- It replaces 'residential_interior' (site work only), which is retired below.
-- Idempotent: steps are upserted by step_no; the set's dependencies are rebuilt from the list below.

INSERT INTO task_template_set (code, name, description) VALUES
  ('residential_interior_full', 'Residential interior: design to handover',
   'Brief, survey, design with client sign-offs, GFC drawings, BOQ and work orders, then site work in the order of the trades, snags and handover')
ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, description = EXCLUDED.description;

INSERT INTO task_template (template_set, step_no, name, description, stage_id, trade_id)
SELECT 'residential_interior_full', s.step_no, s.name, s.description,
       (SELECT id FROM stage WHERE code = s.stage), (SELECT id FROM trade WHERE code = s.trade)
FROM (VALUES
  ( 1, 'Brief & requirements',                    'Who lives there, how they use each room, budget, must-keeps.',                              'brief',              NULL::text),
  ( 2, 'Site survey & measurement',               'Record rooms, sizes and existing problems on a site visit.',                                'site_survey',        NULL),
  ( 3, 'Concept: layout options & mood board',     NULL,                                                                                         'concept',            NULL),
  ( 4, 'Client sign-off: layout & concept',        'Signing off early cuts later revisions.',                                                   'concept',            NULL),
  ( 5, '3D views & material selection',           'Finishes, samples and fittings chosen against the budget.',                                 'design_development', NULL),
  ( 6, 'Client sign-off: design & materials',      NULL,                                                                                         'design_development', NULL),
  ( 7, 'Working drawings issued (GFC)',            'Numbered, dated and stamped Good for Construction. Site works only from the latest issued set; site changes go back through the studio.', 'working_drawings', NULL),
  ( 8, 'BOQ & vendor quotes',                      NULL,                                                                                         'boq_quotes',         NULL),
  ( 9, 'Client sign-off: BOQ & budget',            NULL,                                                                                         'boq_quotes',         NULL),
  (10, 'Vendor work orders',                       'Each trade''s vendor appointed in writing, with scope, rates and dates.',                   'vendor_appointment', NULL),
  (11, 'Demolition',                               NULL,                                                                                         'execution',          'civil'),
  (12, 'Civil changes (walls, chasing, levelling)', 'Chase walls only once the electrical and plumbing layouts are fixed in the GFC set.',       'execution',          'civil'),
  (13, 'Plumbing first fix (concealed)',           NULL,                                                                                         'execution',          'plumbing'),
  (14, 'Electrical first fix (conduits, wiring, points, DB)', 'Includes the AC power points and MCBs the AC installer needs.',                  'execution',          'electrical'),
  (15, 'AC first fix (copper piping, drain)',      'Needs electrical first fix: AC installers do not do the power point / MCB.',               'execution',          'ac_hvac'),
  (16, 'Waterproofing wet areas',                  NULL,                                                                                         'execution',          'waterproofing'),
  (17, 'Waterproofing ponding test (24-48 h)',     'Plug the drain, 25-50 mm of standing water, mark the level, check the ceiling below. A fail means repair and a fresh full test.', 'execution', 'waterproofing'),
  (18, 'False ceiling',                            'Before flooring: dusty overhead work and scaffolding stay off the finished floor.',         'execution',          'false_ceiling'),
  (19, 'Wall putty & primer',                      'Before the floor goes down.',                                                               'execution',          'painting'),
  (20, 'Flooring & wall tiling',                   'Protect the finished floor while the later trades work.',                                   'execution',          'tiling'),
  (21, 'Check sizes for carpentry & modular',      'Re-measure after tiling and wall finishes, before units are cut. Record it on a site visit.', 'execution',        NULL),
  (22, 'Carpentry / modular furniture install',    NULL,                                                                                         'execution',          'carpentry'),
  (23, 'Painting first coat',                      NULL,                                                                                         'execution',          'painting'),
  (24, 'Electrical final fix (switches, lights)',  NULL,                                                                                         'execution',          'electrical'),
  (25, 'AC units install & commissioning',         NULL,                                                                                         'execution',          'ac_hvac'),
  (26, 'Sanitary fixtures',                        NULL,                                                                                         'execution',          'plumbing'),
  (27, 'Painting final coat & touch-ups',          'After the fittings, so fixing them does not mark the final coat.',                          'execution',          'painting'),
  (28, 'Curtains & blinds',                        NULL,                                                                                         'execution',          'curtains_blinds'),
  (29, 'Deep clean',                               NULL,                                                                                         'execution',          'cleaning'),
  (30, 'Snag list & fixes',                        'Walk every room on a snag visit; record each defect as a problem and close it before handover.', 'snags',       NULL),
  (31, 'Handover',                                 'Client walkthrough, keys, warranties and manuals.',                                         'handover',           NULL)
) AS s(step_no, name, description, stage, trade)
ON CONFLICT (template_set, step_no) DO UPDATE
  SET name = EXCLUDED.name, description = EXCLUDED.description,
      stage_id = EXCLUDED.stage_id, trade_id = EXCLUDED.trade_id;

DELETE FROM task_template_dependency WHERE template_set = 'residential_interior_full';

INSERT INTO task_template_dependency (template_set, task_template_id, depends_on_template_id)
SELECT 'residential_interior_full', t.id, p.id
FROM (VALUES
  (2,1), (3,2), (4,3), (5,4), (6,5), (7,6), (8,7), (9,8), (10,9),
  (11,10), (12,11), (13,12), (14,12), (15,14), (16,13), (17,16),
  (18,14), (18,15),
  (19,18),
  (20,17), (20,19),
  (21,20),
  (22,20), (22,21),
  (23,22),
  (24,23), (25,23), (26,23),
  (27,24), (27,25), (27,26),
  (28,27),
  (29,27), (29,28),
  (30,29),
  (31,30)
) AS dep(step_no, needs_step_no)
JOIN task_template t ON t.template_set = 'residential_interior_full' AND t.step_no = dep.step_no
JOIN task_template p ON p.template_set = 'residential_interior_full' AND p.step_no = dep.needs_step_no;

-- The first set stays (tasks already copied from it keep their link) but is no longer offered.
UPDATE task_template_set SET retired_on = DATE '2026-12-15'
 WHERE code = 'residential_interior' AND retired_on IS NULL;
