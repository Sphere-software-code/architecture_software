-- Starting checklists for the 31 steps of 'residential_interior_full' (reference data: copied into tasks made from
-- the template from now on; existing tasks are not touched). Re-run safely: the set's to-dos are replaced.
DELETE FROM task_template_todo WHERE template_set = 'residential_interior_full';
INSERT INTO task_template_todo (template_set, step_no, sort_order, text)
SELECT 'residential_interior_full', s.step_no, s.ord, s.text
FROM (VALUES
  ( 1, 1, 'Meet the client: who lives there and how each room is used'), ( 1, 2, 'Agree the budget and must-keeps'), ( 1, 3, 'Write up the brief and send it to the client'),
  ( 2, 1, 'Measure every room, door and window on a site visit'), ( 2, 2, 'Photograph every wall and ceiling'), ( 2, 3, 'Record existing problems (cracks, damp, leaks)'), ( 2, 4, 'Note existing services: DB, plumbing points, AC'),
  ( 3, 1, 'Draw two or three layout options'), ( 3, 2, 'Make the mood board'), ( 3, 3, 'Present to the client'),
  ( 4, 1, 'Send the chosen layout for sign-off'), ( 4, 2, 'Get the written sign-off and file it'),
  ( 5, 1, 'Make the 3D views of the main rooms'), ( 5, 2, 'Collect finish and material samples'), ( 5, 3, 'Price the selections against the budget'),
  ( 6, 1, 'Present the design and materials'), ( 6, 2, 'Get the written sign-off and file it'),
  ( 7, 1, 'Draw the plans, elevations, electrical and plumbing layouts'), ( 7, 2, 'Check the set against the site measurements'), ( 7, 3, 'Number, date and stamp the set Good for Construction'), ( 7, 4, 'Issue the set to site'),
  ( 8, 1, 'Take off quantities for every trade'), ( 8, 2, 'Get at least two quotes per trade'), ( 8, 3, 'Make the comparison sheet'),
  ( 9, 1, 'Present the BOQ and budget'), ( 9, 2, 'Get the written sign-off and file it'),
  (10, 1, 'Send each trade''s work order: scope, rates, dates'), (10, 2, 'Get each vendor''s acceptance'), (10, 3, 'Share the site rules and contacts'),
  (11, 1, 'Protect what stays (floors, fittings)'), (11, 2, 'Demolish as drawn'), (11, 3, 'Clear the debris'),
  (12, 1, 'Mark walls and chases from the GFC set'), (12, 2, 'Build and chase walls'), (12, 3, 'Level and cure'),
  (13, 1, 'Lay concealed pipes as drawn'), (13, 2, 'Pressure-test the lines'), (13, 3, 'Photograph the pipes before closing'),
  (14, 1, 'Lay conduits and boxes as drawn'), (14, 2, 'Pull the wires'), (14, 3, 'Fix the DB and MCBs, including AC points'), (14, 4, 'Photograph the conduits before closing'),
  (15, 1, 'Lay copper piping and drain lines'), (15, 2, 'Pressure-test the copper'), (15, 3, 'Check the AC power points are in'),
  (16, 1, 'Clean and prime the wet areas'), (16, 2, 'Apply the waterproofing coats'), (16, 3, 'Turn it up the walls as specified'),
  (17, 1, 'Plug the drains and fill 25-50 mm of water'), (17, 2, 'Mark the level'), (17, 3, 'Check the ceiling below after 24-48 hours'), (17, 4, 'Record pass or fail'),
  (18, 1, 'Fix the framing to the drawings'), (18, 2, 'Leave cut-outs for lights and AC'), (18, 3, 'Board and joint'),
  (19, 1, 'Apply putty'), (19, 2, 'Sand'), (19, 3, 'Apply primer'),
  (20, 1, 'Check levels and slopes to drains'), (20, 2, 'Lay floor and wall tiles'), (20, 3, 'Grout'), (20, 4, 'Cover the finished floor'),
  (21, 1, 'Re-measure every carpentry and modular opening'), (21, 2, 'Record the sizes on a site visit'), (21, 3, 'Send the sizes to the factory'),
  (22, 1, 'Check the delivered units against the order'), (22, 2, 'Install the units'), (22, 3, 'Align shutters and fit hardware'),
  (23, 1, 'Apply the first coat'),
  (24, 1, 'Fix switches and sockets'), (24, 2, 'Fix the lights'), (24, 3, 'Test every circuit'),
  (25, 1, 'Mount the indoor and outdoor units'), (25, 2, 'Vacuum and charge'), (25, 3, 'Run and check the cooling'),
  (26, 1, 'Fix the WCs, basins and taps'), (26, 2, 'Check for leaks'),
  (27, 1, 'Apply the final coat'), (27, 2, 'Touch up around the fittings'),
  (28, 1, 'Fix the tracks and rods'), (28, 2, 'Hang the curtains and blinds'),
  (29, 1, 'Deep clean every room'), (29, 2, 'Clean the glass and fittings'),
  (30, 1, 'Walk every room and record each defect'), (30, 2, 'Get each defect fixed'), (30, 3, 'Re-check and close each one'),
  (31, 1, 'Walk the client through every room'), (31, 2, 'Hand over keys, warranties and manuals'), (31, 3, 'Get the handover signed')
) AS s(step_no, ord, text)
WHERE EXISTS (SELECT 1 FROM task_template tt WHERE tt.template_set = 'residential_interior_full' AND tt.step_no = s.step_no);

-- To-dos done by saving data (migration 009): they tick themselves when that data is saved.
UPDATE task_template_todo t SET needs = x.needs
  FROM (VALUES (2, 1, 'survey_visit'), (3, 1, 'drawing'), (7, 3, 'issued_drawing'),
               (21, 2, 'measurement_visit'), (30, 1, 'snag_visit'), (31, 1, 'handover_visit')) AS x(step_no, sort_order, needs)
 WHERE t.template_set = 'residential_interior_full' AND t.step_no = x.step_no AND t.sort_order = x.sort_order;
