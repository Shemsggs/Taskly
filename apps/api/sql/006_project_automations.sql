ALTER TABLE completion_rules RENAME TO automation_rules;
ALTER TABLE automation_rules
  ADD COLUMN status text NOT NULL DEFAULT 'done' CHECK (status IN ('todo', 'in_progress', 'done')),
  ADD COLUMN recipient text NOT NULL DEFAULT 'assignees' CHECK (recipient IN ('assignees', 'owners')),
  DROP CONSTRAINT completion_rules_pkey,
  ADD PRIMARY KEY (project_id, status, recipient);

ALTER TABLE notifications
  DROP CONSTRAINT notifications_kind_check,
  ADD CHECK (kind IN ('assigned', 'completed', 'moved_to_todo', 'moved_to_in_progress'));
