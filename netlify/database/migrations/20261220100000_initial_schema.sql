CREATE TABLE events (
  id             SERIAL PRIMARY KEY,
  person_name    TEXT,
  date_year      INTEGER NOT NULL,
  date_month     INTEGER,
  date_day       INTEGER,
  title          TEXT NOT NULL,
  description    TEXT,
  photo_filename TEXT,
  submitted_at   TIMESTAMP NOT NULL DEFAULT NOW(),
  approved       BOOLEAN NOT NULL DEFAULT FALSE,
  is_primores    BOOLEAN NOT NULL DEFAULT FALSE,
  location_name  TEXT,
  location_lat   DOUBLE PRECISION,
  location_lng   DOUBLE PRECISION,
  url            TEXT
);
CREATE INDEX events_visible_idx ON events (approved, is_primores);
CREATE INDEX events_person_idx  ON events (person_name);

CREATE TABLE profiles (
  person_name    TEXT PRIMARY KEY,
  photo_filename TEXT
);

CREATE TABLE users (
  id         SERIAL PRIMARY KEY,
  email      TEXT NOT NULL,
  name       TEXT NOT NULL DEFAULT '',
  role       TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'superuser', 'user')),
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX users_email_idx ON users (lower(email));

CREATE TABLE login_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL
);

INSERT INTO users (email, name, role) VALUES ('eric@it-mannetje.nl', 'Eric', 'admin');
