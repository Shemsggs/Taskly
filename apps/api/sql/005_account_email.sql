ALTER TABLE users ADD COLUMN email_verified_at timestamptz;

CREATE TABLE account_email_tokens (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('verify', 'reset')),
  expires_at timestamptz NOT NULL,
  UNIQUE (user_id, purpose)
);
