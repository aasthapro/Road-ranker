-- Road Ranker table plan.
-- This matches the reports table already in use.
-- If the table already exists, this file keeps saved reports and does not change a resolved report's priority score.
--
-- On a new computer, create the database, then run this file:
--   CREATE DATABASE road_ranker_db;
--   psql -U postgres -d road_ranker_db -f schema.sql

CREATE TABLE IF NOT EXISTS reports (
  id SERIAL PRIMARY KEY,
  category VARCHAR(100) NOT NULL,
  severity VARCHAR(20) NOT NULL,
  description TEXT,
  photo_url VARCHAR(255),
  lat NUMERIC(10, 8) NOT NULL,
  long NUMERIC(11, 8) NOT NULL,
  device_lat NUMERIC(10, 8),
  device_long NUMERIC(11, 8),
  device_accuracy INTEGER,
  submission_timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  status VARCHAR(20) DEFAULT 'Pending',
  confirmation_count INTEGER DEFAULT 1,
  priority_score DOUBLE PRECISION DEFAULT 0.0,
  confirmed_by TEXT,
  location_score DOUBLE PRECISION DEFAULT 0.35,
  location_status VARCHAR(20) NOT NULL DEFAULT 'pending',
  location_resolved_at TIMESTAMP,
  location_attempt_count INTEGER NOT NULL DEFAULT 0,
  location_next_retry_at TIMESTAMP,
  location_claim_id TEXT,
  road_class VARCHAR(32),
  road_osm_id BIGINT,
  road_distance_m INTEGER,
  road_match VARCHAR(20),
  hospital_distance_m INTEGER,
  school_distance_m INTEGER
);

-- Browser ids that already counted toward this report, separated by commas.
-- This adds the column when the table was created before it existed.
-- New logins do not use this column. It is kept so older rows are not erased.
ALTER TABLE reports ADD COLUMN IF NOT EXISTS confirmed_by TEXT;

-- One row per citizen. password_hash is the scrambled password, not the password itself.
-- role is citizen or admin. Public registration always creates a citizen.
-- From the server folder, grant or revoke admin access with:
--   node --env-file=.env scripts/set-user-role.js person@example.com admin
--   node --env-file=.env scripts/set-user-role.js person@example.com citizen
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  full_name VARCHAR(100) NOT NULL,
  email VARCHAR(255) NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role VARCHAR(20) NOT NULL DEFAULT 'citizen',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT users_role_check CHECK (role IN ('citizen', 'admin'))
);

-- Existing accounts keep whatever role they already have.
ALTER TABLE users ADD COLUMN IF NOT EXISTS role VARCHAR(20) NOT NULL DEFAULT 'citizen';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'users_role_check'
  ) THEN
    ALTER TABLE users
      ADD CONSTRAINT users_role_check CHECK (role IN ('citizen', 'admin'));
  END IF;
END $$;

-- Google account id for Continue with Google. Empty for password-only accounts.
-- A new Google account still stores password_hash: a random value that person never sees.
-- Password login then fails. The role stays citizen until an administrator changes it.
ALTER TABLE users ADD COLUMN IF NOT EXISTS google_sub VARCHAR(255);

CREATE UNIQUE INDEX IF NOT EXISTS users_google_sub_key ON users (google_sub);

-- Location importance. The map pin is classified after the report is saved.
-- location_status is pending, in_progress, unavailable, resolved, or not_requested.
-- A resolved report keeps the priority score it already has.
ALTER TABLE reports ADD COLUMN IF NOT EXISTS location_score DOUBLE PRECISION DEFAULT 0.35;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS location_status VARCHAR(20) DEFAULT 'pending';
ALTER TABLE reports ADD COLUMN IF NOT EXISTS location_resolved_at TIMESTAMP;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS location_attempt_count INTEGER DEFAULT 0;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS location_next_retry_at TIMESTAMP;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS location_claim_id TEXT;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS road_class VARCHAR(32);
ALTER TABLE reports ADD COLUMN IF NOT EXISTS road_osm_id BIGINT;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS road_distance_m INTEGER;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS road_match VARCHAR(20);
ALTER TABLE reports ADD COLUMN IF NOT EXISTS hospital_distance_m INTEGER;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS school_distance_m INTEGER;

UPDATE reports
SET location_status = 'pending'
WHERE location_status IS NULL;

UPDATE reports
SET location_attempt_count = 0
WHERE location_attempt_count IS NULL;

ALTER TABLE reports ALTER COLUMN location_status SET DEFAULT 'pending';
ALTER TABLE reports ALTER COLUMN location_status SET NOT NULL;
ALTER TABLE reports ALTER COLUMN location_attempt_count SET DEFAULT 0;
ALTER TABLE reports ALTER COLUMN location_attempt_count SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'reports_location_status_check'
  ) THEN
    ALTER TABLE reports
      ADD CONSTRAINT reports_location_status_check
      CHECK (location_status IN ('pending', 'in_progress', 'unavailable', 'resolved', 'not_requested'));
  END IF;
END $$;

-- Reports already resolved before location lookup existed keep their score.
-- This does not set priority_score. Later resolved reports are left unchanged
-- once a lookup has been claimed or stored.
UPDATE reports
SET location_score = 0.35,
    location_status = 'not_requested',
    location_attempt_count = 0,
    location_next_retry_at = NULL,
    location_claim_id = NULL
WHERE status = 'Resolved'
  AND location_status = 'pending'
  AND location_attempt_count = 0
  AND location_claim_id IS NULL
  AND location_resolved_at IS NULL;

-- Which citizen filed the report. Empty for reports saved before accounts existed.
ALTER TABLE reports
  ADD COLUMN IF NOT EXISTS user_id INTEGER REFERENCES users(id) ON DELETE RESTRICT;

-- A new report filed even though a nearby open report of the same category was shown.
-- One row per nearby report the citizen chose to keep separate.
CREATE TABLE IF NOT EXISTS report_overrides (
  id SERIAL PRIMARY KEY,
  report_id INTEGER NOT NULL REFERENCES reports(id) ON DELETE RESTRICT,
  matched_report_id INTEGER NOT NULL REFERENCES reports(id) ON DELETE RESTRICT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Same values the report form and the API accept.
-- The old category name is renamed before the category check.
-- Any other category is left unchanged, and the category check waits until it is reviewed.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'reports_severity_check'
  ) THEN
    ALTER TABLE reports
      ADD CONSTRAINT reports_severity_check
      CHECK (severity IN ('Low', 'Medium', 'High'));
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'reports_status_check'
  ) THEN
    ALTER TABLE reports
      ADD CONSTRAINT reports_status_check
      CHECK (status IN ('Pending', 'In Progress', 'Resolved'));
  END IF;
END $$;

UPDATE reports
SET category = 'Damaged Road Sign'
WHERE category = 'Damaged Road';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'reports_category_check'
  ) AND NOT EXISTS (
    SELECT 1 FROM reports
    WHERE category IS NULL
       OR category NOT IN ('Pothole', 'Waterlogging', 'Damaged Road Sign', 'Street Light Out', 'Other')
  ) THEN
    ALTER TABLE reports
      ADD CONSTRAINT reports_category_check
      CHECK (category IN ('Pothole', 'Waterlogging', 'Damaged Road Sign', 'Street Light Out', 'Other'));
  END IF;
END $$;

-- One row for every report status transition. Rows are inserted and never updated.
-- old_status is empty for the citizen's original submission.
CREATE TABLE IF NOT EXISTS report_status_history (
  id SERIAL PRIMARY KEY,
  report_id INTEGER NOT NULL REFERENCES reports(id) ON DELETE RESTRICT,
  old_status VARCHAR(20),
  new_status VARCHAR(20) NOT NULL,
  changed_by INTEGER REFERENCES users(id) ON DELETE RESTRICT,
  changed_by_name VARCHAR(100),
  changed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT report_status_history_old_status_check
    CHECK (old_status IS NULL OR old_status IN ('Pending', 'In Progress', 'Resolved')),
  CONSTRAINT report_status_history_new_status_check
    CHECK (new_status IN ('Pending', 'In Progress', 'Resolved'))
);

CREATE INDEX IF NOT EXISTS report_status_history_report_id_idx
  ON report_status_history (report_id, changed_at, id);

-- Reports saved before history existed get the submission row.
-- A report that is no longer Pending also gets one jump to its current status.
-- The steps between those two moments were not stored.
INSERT INTO report_status_history (
  report_id, old_status, new_status, changed_by, changed_by_name, changed_at
)
SELECT r.id, NULL, 'Pending', r.user_id, u.full_name,
       COALESCE(r.submission_timestamp, CURRENT_TIMESTAMP)
FROM reports r
LEFT JOIN users u ON u.id = r.user_id
WHERE NOT EXISTS (
  SELECT 1 FROM report_status_history h WHERE h.report_id = r.id
);

INSERT INTO report_status_history (
  report_id, old_status, new_status, changed_by, changed_by_name, changed_at
)
SELECT r.id, 'Pending', r.status, NULL, NULL,
       COALESCE(r.submission_timestamp, CURRENT_TIMESTAMP)
FROM reports r
WHERE r.status <> 'Pending'
  AND NOT EXISTS (
    SELECT 1
    FROM report_status_history h
    WHERE h.report_id = r.id
      AND h.old_status IS NOT NULL
  );

-- One row each time a logged-in citizen counts toward a report.
-- The primary key blocks the same citizen from counting twice for the same report.
CREATE TABLE IF NOT EXISTS report_confirmations (
  report_id INTEGER NOT NULL REFERENCES reports(id) ON DELETE RESTRICT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (report_id, user_id)
);
