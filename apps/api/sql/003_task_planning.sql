ALTER TABLE tasks ADD COLUMN priority text NOT NULL DEFAULT 'none'
  CHECK (priority IN ('none', 'low', 'medium', 'high', 'urgent'));
ALTER TABLE tasks ADD COLUMN start_on date;
ALTER TABLE tasks ADD COLUMN due_on date;
ALTER TABLE tasks ADD COLUMN labels text[] NOT NULL DEFAULT '{}';
ALTER TABLE tasks ADD CHECK (start_on IS NULL OR due_on IS NULL OR start_on <= due_on);
ALTER TABLE tasks ADD UNIQUE (workspace_id, id);

CREATE TABLE task_assignees (
  workspace_id uuid NOT NULL,
  task_id uuid NOT NULL,
  user_id uuid NOT NULL,
  PRIMARY KEY (task_id, user_id),
  FOREIGN KEY (workspace_id, task_id) REFERENCES tasks(workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, user_id) REFERENCES workspace_members(workspace_id, user_id) ON DELETE CASCADE
);

CREATE INDEX task_assignees_by_member ON task_assignees (workspace_id, user_id, task_id);
CREATE INDEX tasks_by_due_date ON tasks (workspace_id, project_id, due_on) WHERE due_on IS NOT NULL;
