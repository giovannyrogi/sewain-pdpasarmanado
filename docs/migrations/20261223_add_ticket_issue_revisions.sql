-- Apply after 20261222_create_ticket_issues.sql and before deploying edit support.
BEGIN;

ALTER TABLE ticket_issues
  ADD COLUMN revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0);

CREATE TABLE ticket_issue_revisions (
  id BIGSERIAL PRIMARY KEY,
  ticket_issue_id BIGINT NOT NULL REFERENCES ticket_issues(id) ON DELETE RESTRICT,
  revision INTEGER NOT NULL CHECK (revision > 0),
  previous_content JSONB NOT NULL CHECK (jsonb_typeof(previous_content) = 'object'),
  corrected_content JSONB NOT NULL CHECK (jsonb_typeof(corrected_content) = 'object'),
  reason TEXT NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 500),
  corrected_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  corrector_name TEXT NOT NULL,
  corrected_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (ticket_issue_id, revision)
);

COMMIT;
