-- GoGig compatibility schema. The singleton row is the transaction boundary
-- while the legacy route handlers still use a shared data snapshot.
CREATE TABLE IF NOT EXISTS gogig_state (
  id smallint PRIMARY KEY CHECK (id = 1),
  revision bigint NOT NULL DEFAULT 0,
  data jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(data) = 'object')
);
INSERT INTO gogig_state (id) VALUES (1) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS gogig_uploads (
  name text PRIMARY KEY CHECK (name ~ '^[a-zA-Z0-9._-]+[.](png|jpg|jpeg|webp)$'),
  content bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Neither table is intended for a public Data API. Credentials stay server-side.
REVOKE ALL ON gogig_state, gogig_uploads FROM PUBLIC;
