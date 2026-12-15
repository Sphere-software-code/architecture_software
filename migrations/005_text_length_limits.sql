-- Length limits on names and free text (found by the 2026-12-15 stress test: a 200,000-character task name was saved).
-- Generous enough for any real name or note; the website shows a plain message when one is too long.

ALTER TABLE project     ADD CONSTRAINT project_name_length      CHECK (length(name) <= 200),
                        ADD CONSTRAINT project_code_length      CHECK (length(code) <= 30);
ALTER TABLE client      ADD CONSTRAINT client_name_length       CHECK (length(name) <= 200);
ALTER TABLE person      ADD CONSTRAINT person_full_name_length  CHECK (length(full_name) <= 120);
ALTER TABLE vendor      ADD CONSTRAINT vendor_name_length       CHECK (length(name) <= 200);
ALTER TABLE task        ADD CONSTRAINT task_name_length         CHECK (length(name) <= 200),
                        ADD CONSTRAINT task_description_length  CHECK (length(description) <= 4000);
ALTER TABLE task_template ADD CONSTRAINT task_template_name_length CHECK (length(name) <= 200);
ALTER TABLE space       ADD CONSTRAINT space_name_length        CHECK (length(name) <= 100);
ALTER TABLE drawing     ADD CONSTRAINT drawing_number_length    CHECK (length(number) <= 40),
                        ADD CONSTRAINT drawing_title_length     CHECK (length(title) <= 200);
ALTER TABLE observation ADD CONSTRAINT observation_description_length CHECK (length(description) <= 2000),
                        ADD CONSTRAINT observation_action_length      CHECK (length(action_needed) <= 1000),
                        ADD CONSTRAINT observation_where_length       CHECK (length(location_detail) <= 300);
