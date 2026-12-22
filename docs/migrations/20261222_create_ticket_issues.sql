BEGIN;

CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE ticket_issues (
  id BIGSERIAL PRIMARY KEY,
  request_id UUID NOT NULL UNIQUE,
  template_key TEXT NOT NULL,
  template_version INTEGER NOT NULL CHECK (template_version > 0),
  series VARCHAR(12) NOT NULL CHECK (series ~ '^[A-Z]{1,12}$'),
  first_number INTEGER NOT NULL CHECK (first_number > 0),
  last_number INTEGER NOT NULL CHECK (last_number >= first_number AND last_number <= 999999999),
  digits SMALLINT NOT NULL CHECK (digits BETWEEN 1 AND 9 AND length(last_number::text) <= digits),
  content JSONB NOT NULL CHECK (jsonb_typeof(content) = 'object'),
  issued_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  issuer_name TEXT NOT NULL,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT ticket_issues_max_count CHECK (last_number - first_number < 1000),
  CONSTRAINT ticket_issues_no_overlap EXCLUDE USING gist (
    series WITH =,
    int4range(first_number, last_number, '[]') WITH &&
  )
);

COMMIT;
