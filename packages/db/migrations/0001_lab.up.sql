CREATE TYPE lab_role AS ENUM ('student', 'instructor', 'admin');
CREATE TYPE lab_grade AS ENUM ('gold', 'pass', 'fail');
CREATE TYPE lab_experiment AS ENUM ('cutoff-frequency', 'klystron-tuning', 'waveguide-measurement', 'swr-reflection');
CREATE TYPE lab_run_status AS ENUM ('active', 'submitted', 'archived');
CREATE TYPE lab_noise_profile AS ENUM ('ideal', 'realistic');

CREATE TABLE lab_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email varchar(254) NOT NULL,
  name varchar(120) NOT NULL,
  password_hash text NOT NULL,
  role lab_role NOT NULL DEFAULT 'student',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lab_users_email_normalized CHECK (email = lower(btrim(email)) AND length(email) > 0)
);
CREATE UNIQUE INDEX lab_users_email_uq ON lab_users (email);

CREATE TABLE lab_auth_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES lab_users (id) ON DELETE CASCADE,
  token_digest varchar(128) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);
CREATE UNIQUE INDEX lab_auth_sessions_token_uq ON lab_auth_sessions (token_digest);
CREATE INDEX lab_auth_sessions_user_idx ON lab_auth_sessions (user_id);
CREATE INDEX lab_auth_sessions_expiration_idx ON lab_auth_sessions (expires_at);

CREATE TABLE lab_cohorts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES lab_users (id),
  name varchar(120) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lab_cohorts_name_not_blank CHECK (length(btrim(name)) > 0)
);
CREATE UNIQUE INDEX lab_cohorts_owner_name_uq ON lab_cohorts (owner_id, name);

CREATE TABLE lab_cohort_memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cohort_id uuid NOT NULL REFERENCES lab_cohorts (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES lab_users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX lab_memberships_cohort_user_uq ON lab_cohort_memberships (cohort_id, user_id);
CREATE INDEX lab_memberships_user_idx ON lab_cohort_memberships (user_id);

CREATE TABLE lab_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES lab_users (id),
  cohort_id uuid REFERENCES lab_cohorts (id),
  experiment_id lab_experiment NOT NULL,
  seed bigint NOT NULL,
  profile lab_noise_profile NOT NULL,
  config_snapshot jsonb NOT NULL,
  snapshot jsonb NOT NULL,
  snapshot_seq integer NOT NULL DEFAULT -1,
  revision integer NOT NULL DEFAULT 0,
  status lab_run_status NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  replacement_run_id uuid REFERENCES lab_runs (id),
  CONSTRAINT lab_runs_valid_position CHECK (snapshot_seq >= -1 AND revision >= 0),
  CONSTRAINT lab_runs_config_identity CHECK ((
    config_snapshot->>'experimentId' = experiment_id::text AND
    config_snapshot->>'profile' = profile::text AND
    length(config_snapshot->>'engineVersion') > 0
  ) IS TRUE),
  CONSTRAINT lab_runs_archive_consistency CHECK (
    (status = 'archived') = (archived_at IS NOT NULL) AND
    (replacement_run_id IS NULL OR status = 'archived')
  )
);
CREATE INDEX lab_runs_user_created_idx ON lab_runs (user_id, created_at, id);
CREATE INDEX lab_runs_cohort_idx ON lab_runs (cohort_id);

CREATE TABLE lab_run_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES lab_runs (id) ON DELETE CASCADE,
  seq integer NOT NULL,
  event_type varchar(64) NOT NULL,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lab_run_events_valid_seq CHECK (seq >= 0)
);
CREATE UNIQUE INDEX lab_run_events_run_seq_uq ON lab_run_events (run_id, seq);

CREATE TABLE lab_action_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES lab_runs (id) ON DELETE CASCADE,
  idempotency_key varchar(128) NOT NULL,
  request_hash varchar(64) NOT NULL,
  response jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lab_action_batches_valid_hash CHECK (request_hash ~ '^[a-f0-9]{64}$')
);
CREATE UNIQUE INDEX lab_action_batches_run_key_uq ON lab_action_batches (run_id, idempotency_key);

CREATE TABLE lab_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES lab_runs (id),
  grade lab_grade NOT NULL,
  checks jsonb NOT NULL,
  hints jsonb NOT NULL,
  log_hash varchar(64) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lab_submissions_valid_hash CHECK (log_hash ~ '^[a-f0-9]{64}$'),
  CONSTRAINT lab_submissions_valid_arrays CHECK (jsonb_typeof(checks) = 'array' AND jsonb_typeof(hints) = 'array')
);
CREATE UNIQUE INDEX lab_submissions_run_uq ON lab_submissions (run_id);
CREATE INDEX lab_submissions_created_idx ON lab_submissions (created_at, id);

CREATE FUNCTION lab_reject_submission_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Lab submissions are immutable' USING ERRCODE = '55000';
END;
$$;
CREATE TRIGGER lab_submissions_immutable BEFORE UPDATE OR DELETE ON lab_submissions
  FOR EACH ROW EXECUTE FUNCTION lab_reject_submission_mutation();

CREATE TABLE lab_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid NOT NULL REFERENCES lab_users (id),
  action varchar(64) NOT NULL,
  run_id uuid REFERENCES lab_runs (id),
  target_user_id uuid REFERENCES lab_users (id),
  details jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX lab_audit_logs_actor_idx ON lab_audit_logs (actor_id, created_at);

CREATE TABLE lab_legacy_imports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fingerprint varchar(64) NOT NULL,
  run_id uuid NOT NULL REFERENCES lab_runs (id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX lab_legacy_imports_fingerprint_uq ON lab_legacy_imports (fingerprint);
