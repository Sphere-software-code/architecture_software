-- The client sign-off steps of 'residential_interior_full' (migration 014): tasks made from them are completed only
-- once their approval is approved. Re-run safely.
UPDATE task_template SET needs_approval = (step_no IN (4, 6, 9, 31)) WHERE template_set = 'residential_interior_full';
