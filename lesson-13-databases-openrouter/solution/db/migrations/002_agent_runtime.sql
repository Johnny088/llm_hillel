BEGIN;

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'catalog_agent_runtime') THEN
    CREATE ROLE catalog_agent_runtime
      LOGIN
      NOSUPERUSER
      NOCREATEDB
      NOCREATEROLE
      NOINHERIT
      NOBYPASSRLS;
  END IF;
END
$roles$;

ALTER ROLE catalog_agent_runtime
  LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;

CREATE SCHEMA IF NOT EXISTS lesson13_openrouter_runtime;
REVOKE ALL ON SCHEMA lesson13_openrouter_runtime FROM PUBLIC;
GRANT USAGE ON SCHEMA lesson13_openrouter_runtime TO catalog_agent_runtime;
REVOKE CREATE ON SCHEMA lesson13_openrouter_runtime FROM catalog_agent_runtime;

CREATE TABLE IF NOT EXISTS lesson13_openrouter_runtime.catalog_pending_approvals (
  agent_domain text NOT NULL CHECK (char_length(agent_domain) BETWEEN 1 AND 100),
  thread_id text NOT NULL CHECK (char_length(thread_id) BETWEEN 1 AND 200),
  actor_user_id text NOT NULL CHECK (actor_user_id ~ '^user-[a-z0-9]+(?:-[a-z0-9]+)*$'),
  tenant_id text NOT NULL CHECK (tenant_id ~ '^tenant-[a-z0-9]+(?:-[a-z0-9]+)*$'),
  permissions text[] NOT NULL,
  action jsonb NOT NULL CHECK (jsonb_typeof(action) = 'object'),
  decision_state text NOT NULL DEFAULT 'pending'
    CHECK (decision_state IN ('pending', 'decision_started')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (agent_domain, thread_id)
);

ALTER TABLE lesson13_openrouter_runtime.catalog_pending_approvals
  ADD COLUMN IF NOT EXISTS decision_state text NOT NULL DEFAULT 'pending'
    CHECK (decision_state IN ('pending', 'decision_started'));

REVOKE ALL ON TABLE lesson13_openrouter_runtime.catalog_pending_approvals FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE
  ON TABLE lesson13_openrouter_runtime.catalog_pending_approvals
  TO catalog_agent_runtime;

GRANT USAGE ON SCHEMA lesson13_openrouter_catalog_checkpoints,
  lesson13_openrouter_content_review_checkpoints,
  lesson13_openrouter_security_checkpoints
  TO catalog_agent_runtime;
REVOKE CREATE ON SCHEMA lesson13_openrouter_catalog_checkpoints,
  lesson13_openrouter_content_review_checkpoints,
  lesson13_openrouter_security_checkpoints
  FROM PUBLIC, catalog_agent_runtime;
REVOKE ALL ON TABLE
  lesson13_openrouter_catalog_checkpoints.checkpoint_migrations,
  lesson13_openrouter_catalog_checkpoints.checkpoints,
  lesson13_openrouter_catalog_checkpoints.checkpoint_blobs,
  lesson13_openrouter_catalog_checkpoints.checkpoint_writes,
  lesson13_openrouter_content_review_checkpoints.checkpoint_migrations,
  lesson13_openrouter_content_review_checkpoints.checkpoints,
  lesson13_openrouter_content_review_checkpoints.checkpoint_blobs,
  lesson13_openrouter_content_review_checkpoints.checkpoint_writes,
  lesson13_openrouter_security_checkpoints.checkpoint_migrations,
  lesson13_openrouter_security_checkpoints.checkpoints,
  lesson13_openrouter_security_checkpoints.checkpoint_blobs,
  lesson13_openrouter_security_checkpoints.checkpoint_writes
  FROM PUBLIC, catalog_agent_runtime;
GRANT SELECT ON TABLE
  lesson13_openrouter_catalog_checkpoints.checkpoint_migrations,
  lesson13_openrouter_content_review_checkpoints.checkpoint_migrations,
  lesson13_openrouter_security_checkpoints.checkpoint_migrations
  TO catalog_agent_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  lesson13_openrouter_catalog_checkpoints.checkpoints,
  lesson13_openrouter_catalog_checkpoints.checkpoint_blobs,
  lesson13_openrouter_catalog_checkpoints.checkpoint_writes,
  lesson13_openrouter_content_review_checkpoints.checkpoints,
  lesson13_openrouter_content_review_checkpoints.checkpoint_blobs,
  lesson13_openrouter_content_review_checkpoints.checkpoint_writes,
  lesson13_openrouter_security_checkpoints.checkpoints,
  lesson13_openrouter_security_checkpoints.checkpoint_blobs,
  lesson13_openrouter_security_checkpoints.checkpoint_writes
  TO catalog_agent_runtime;

COMMIT;
