-- Trades. Idempotent: re-running updates names and order.
INSERT INTO trade (code, name, sort_order) VALUES
  ('civil',            'Civil',               1),
  ('electrical',       'Electrical',          2),
  ('plumbing',         'Plumbing',            3),
  ('ac_hvac',          'AC / HVAC',           4),
  ('waterproofing',    'Waterproofing',       5),
  ('tiling',           'Tiling',              6),
  ('false_ceiling',    'False ceiling',       7),
  ('carpentry',        'Carpentry',           8),
  ('modular_kitchen',  'Modular kitchen',     9),
  ('painting',         'Painting',           10),
  ('lighting',         'Lighting',           11),
  ('glass_aluminium',  'Glass / aluminium',  12),
  ('home_automation',  'Home automation',    13),
  ('curtains_blinds',  'Curtains & blinds',  14),
  ('cleaning',         'Cleaning',           15)
ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, sort_order = EXCLUDED.sort_order;
