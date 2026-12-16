-- A room is a real room (Kitchen, Master bedroom, Bathroom 2). Something that covers the whole project has no room:
-- its space_id is null (see 001: "null = whole project"). This keeps a stand-in room such as "Whole project",
-- "Whole site" or "All rooms" from being made by a form, a paste or an Excel upload (12-16). No such room existed in
-- either database when this was added, so nothing is moved or deleted here.
ALTER TABLE space ADD CONSTRAINT space_name_is_a_room
  CHECK (lower(btrim(name)) !~ '^((the )?(whole|entire) (project|site|house|home|flat|apartment|place)|all rooms|no room|none|n/?a|-+)$');
