-- Project stages, in order. Idempotent: re-running updates names and order.
INSERT INTO stage (code, name, sort_order) VALUES
  ('brief',               'Brief',                 1),
  ('site_survey',         'Site survey',           2),
  ('concept',             'Concept',               3),
  ('design_development',  'Design development',    4),
  ('working_drawings',    'Working drawings',      5),
  ('boq_quotes',          'BOQ & quotes',          6),
  ('vendor_appointment',  'Vendor appointment',    7),
  ('execution',           'Execution',             8),
  ('snags',               'Snags',                 9),
  ('handover',            'Handover',             10)
ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, sort_order = EXCLUDED.sort_order;
