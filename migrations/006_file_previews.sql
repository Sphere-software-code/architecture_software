-- Design files (Phase 4): how each file is shown in the browser.
--   preview_kind       'image' (a picture: photos, PDF first page), 'dxf' (drawn by the DXF viewer: DXF, and DWG
--                      converted to DXF), 'ifc' (the 3D model viewer); null until a preview is ready
--   thumb_storage_key  a small picture for lists (images, PDFs, DWGs)
--   preview_note       what went wrong or was left out while converting, even when a preview was made
-- One copy of a file per project: uploading the same bytes again finds the existing one.

ALTER TABLE file
  ADD COLUMN preview_kind      text CHECK (preview_kind IN ('image', 'dxf', 'ifc')),
  ADD COLUMN thumb_storage_key text,
  ADD COLUMN preview_note      text,
  ADD CONSTRAINT file_original_filename_length CHECK (length(original_filename) BETWEEN 1 AND 255),
  ADD CONSTRAINT file_ready_has_kind CHECK (preview_status <> 'ready' OR preview_kind IS NOT NULL);

CREATE UNIQUE INDEX file_project_sha256_key ON file (project_id, sha256);
CREATE INDEX file_project_idx ON file (project_id, uploaded_at DESC);

COMMENT ON COLUMN file.preview_kind IS 'How the browser shows it: image, dxf (DXF viewer) or ifc (3D viewer)';
COMMENT ON COLUMN file.thumb_storage_key IS 'Small picture for lists, under previews/';
COMMENT ON COLUMN file.preview_note IS 'Warnings from the conversion (what may look wrong), or why it failed';
