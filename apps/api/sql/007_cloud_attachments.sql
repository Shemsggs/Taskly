ALTER TABLE task_attachments
  ALTER COLUMN contents DROP NOT NULL,
  ADD COLUMN stored_size integer,
  ADD CONSTRAINT attachment_contents_or_object CHECK (
    (contents IS NOT NULL AND stored_size IS NULL) OR
    (contents IS NULL AND stored_size IS NOT NULL AND stored_size BETWEEN 1 AND 5242880)
  );
