LOCK TABLE lab_runs IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM lab_runs WHERE experiment_id::text = 'smith-impedance') THEN
    RAISE EXCEPTION 'Cannot roll back while Smith impedance runs exist.';
  END IF;
END;
$$;

ALTER TYPE lab_experiment RENAME TO lab_experiment_with_smith;
CREATE TYPE lab_experiment AS ENUM ('cutoff-frequency', 'klystron-tuning', 'waveguide-measurement', 'swr-reflection');
ALTER TABLE lab_runs ALTER COLUMN experiment_id TYPE lab_experiment USING experiment_id::text::lab_experiment;
DROP TYPE lab_experiment_with_smith;
