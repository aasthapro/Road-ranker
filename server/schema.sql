-- Road Ranker table plan.
-- This matches the reports table already in use.
-- If the table already exists, this file leaves your saved reports untouched.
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
  confirmed_by TEXT
);

-- Browser ids that already counted toward this report, separated by commas.
-- This adds the column when the table was created before it existed.
-- New logins do not use this column. It is kept so older rows are not erased.
ALTER TABLE reports ADD COLUMN IF NOT EXISTS confirmed_by TEXT;

-- One row per citizen. password_hash is the scrambled password, not the password itself.
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  full_name VARCHAR(100) NOT NULL,
  email VARCHAR(255) NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Which citizen filed the report. Empty for reports saved before accounts existed.
ALTER TABLE reports
  ADD COLUMN IF NOT EXISTS user_id INTEGER REFERENCES users(id) ON DELETE RESTRICT;

-- One row each time a logged-in citizen counts toward a report.
-- The primary key blocks the same citizen from counting twice for the same report.
CREATE TABLE IF NOT EXISTS report_confirmations (
  report_id INTEGER NOT NULL REFERENCES reports(id) ON DELETE RESTRICT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (report_id, user_id)
);
